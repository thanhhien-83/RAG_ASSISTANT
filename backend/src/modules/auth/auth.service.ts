import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import * as crypto from 'crypto';
import { User, UserRole } from '../../entities/user.entity';

const DEFAULT_GOOGLE_CLIENT_ID =
  '224420827928-gp0mcj8qg0e0ql68hged9m5u2t2oii3f.apps.googleusercontent.com';
const GOOGLE_OAUTH_PASSWORD_SENTINEL = 'GOOGLE_OAUTH_DISABLED$';

export interface GoogleLoginPayload {
  accessToken?: string;
  idToken?: string;
  credential?: string;
  code?: string;
  redirectUri?: string;
}

interface VerifiedGoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  picture?: string;
}

@Injectable()
export class AuthService {
  private readonly googleClientId: string;
  private readonly googleClientSecret: string;
  private readonly googleRedirectUri: string;
  private readonly frontendUrl: string;

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {
    this.googleClientId = (
      this.configService.get<string>('GOOGLE_CLIENT_ID') ||
      DEFAULT_GOOGLE_CLIENT_ID
    ).trim();
    this.googleClientSecret = (
      this.configService.get<string>('GOOGLE_CLIENT_SECRET') || ''
    ).trim();
    this.googleRedirectUri = (
      this.configService.get<string>('GOOGLE_REDIRECT_URI') ||
      'https://ragasistant.huathanhhien.id.vn/api/auth/google/callback'
    ).trim();
    this.frontendUrl = (
      this.configService.get<string>('FRONTEND_URL') ||
      'https://ragasistant.huathanhhien.id.vn'
    )
      .trim()
      .replace(/\/+$/, '');
  }

  getGoogleOAuthPublicConfig() {
    return {
      client_id: this.googleClientId,
      redirect_uri: this.googleRedirectUri,
      redirect_flow_enabled: Boolean(this.googleClientSecret),
    };
  }

  getFrontendUrl(): string {
    return this.frontendUrl;
  }

  buildGoogleAuthorizationUrl(): string {
    const params = new URLSearchParams({
      client_id: this.googleClientId,
      redirect_uri: this.googleRedirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  private hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  /**
   * Sinh chuỗi khóa mật khẩu không thể đăng nhập cho tài khoản tạo từ Google OAuth 2.0:
   * - Đáp ứng ràng buộc NOT NULL VARCHAR(255) của cột `password_hash` trong bảng `users`.
   * - Gắn tiền tố nhận diện `GOOGLE_OAUTH_DISABLED$<sub_tail>:` kèm băm scrypt 256-bit ngẫu nhiên.
   * - Hàm `verifyPassword()` chặn cứng tiền tố này nên không một mật khẩu nào có thể khớp.
   */
  private createSafeOAuthPlaceholderPasswordHash(googleSub: string): string {
    const safeSubTail = (googleSub || 'oauth')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(-12);
    const randomSecret = crypto.randomBytes(32).toString('hex');
    return `${GOOGLE_OAUTH_PASSWORD_SENTINEL}${safeSubTail}:${this.hashPassword(randomSecret)}`;
  }

  private isGoogleOAuthOnlyPassword(storedHash: string): boolean {
    return Boolean(
      storedHash && storedHash.startsWith(GOOGLE_OAUTH_PASSWORD_SENTINEL),
    );
  }

  private verifyPassword(password: string, storedHash: string): boolean {
    if (!storedHash || this.isGoogleOAuthOnlyPassword(storedHash)) {
      return false;
    }
    if (!storedHash.includes(':')) {
      return password === storedHash;
    }
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) {
      return false;
    }
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    const keyBuf = Buffer.from(key, 'hex');
    const derivedBuf = Buffer.from(derived, 'hex');
    if (keyBuf.length !== derivedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  }

  private buildTokenResponse(user: User) {
    const payload = {
      sub: user.user_id,
      username: user.username,
      role: user.role,
    };

    return {
      access_token: this.jwtService.sign(payload),
      user: {
        user_id: user.user_id,
        username: user.username,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        is_active: user.is_active,
        is_online: user.is_online,
      },
    };
  }

  /**
   * Sinh `username` an toàn, duy nhất (tối đa 50 ký tự) khi Google OAuth 2.0 không trả về trường `username`.
   */
  private async generateSafeUniqueUsername(
    email: string,
    googleSub: string,
  ): Promise<string> {
    const localPart = (email.split('@')[0] || '')
      .toLowerCase()
      .replace(/[^a-z0-9_.]/g, '')
      .replace(/^[._]+|[._]+$/g, '')
      .slice(0, 32);

    const subSuffix = (googleSub || '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(-6);

    const baseUsername = localPart || `gg_${subSuffix || Date.now().toString().slice(-8)}`;

    const existingBase = await this.userRepo.findOne({
      where: { username: baseUsername },
    });
    if (!existingBase) {
      return baseUsername;
    }

    // Nếu trùng username với tài khoản có sẵn, gắn hậu tố định danh từ Google sub
    if (subSuffix) {
      const candidateWithSub = `${baseUsername.slice(0, 42)}_${subSuffix}`;
      const existingSub = await this.userRepo.findOne({
        where: { username: candidateWithSub },
      });
      if (!existingSub) {
        return candidateWithSub;
      }
    }

    // Dự phòng cuối cùng bằng hậu tố ngẫu nhiên
    const randomSuffix = crypto.randomBytes(3).toString('hex');
    return `${baseUsername.slice(0, 42)}_${randomSuffix}`;
  }

  /**
   * Xác thực trực tiếp Access Token với máy chủ Google OAuth 2.0 (`tokeninfo` + `userinfo`).
   */
  private async verifyGoogleAccessToken(
    accessToken: string,
  ): Promise<VerifiedGoogleProfile> {
    try {
      const tokenInfoRes = await axios.get(
        'https://oauth2.googleapis.com/tokeninfo',
        {
          params: { access_token: accessToken },
          timeout: 10000,
        },
      );
      const tokenInfo = tokenInfoRes.data;

      const aud = tokenInfo?.aud || tokenInfo?.azp;
      if (this.googleClientId && aud !== this.googleClientId) {
        throw new UnauthorizedException(
          'Google Access Token không thuộc về ứng dụng này (Client ID không khớp).',
        );
      }
      if (Number(tokenInfo?.expires_in || 0) <= 0) {
        throw new UnauthorizedException('Google Access Token đã hết hạn.');
      }

      const userInfoRes = await axios.get(
        'https://www.googleapis.com/oauth2/v3/userinfo',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          timeout: 10000,
        },
      );
      const profile = userInfoRes.data;

      const composedName = [profile?.given_name, profile?.family_name]
        .filter(Boolean)
        .join(' ')
        .trim();

      return {
        sub: String(profile?.sub || tokenInfo?.sub || ''),
        email: String(profile?.email || tokenInfo?.email || '')
          .trim()
          .toLowerCase(),
        emailVerified:
          profile?.email_verified === true ||
          profile?.email_verified === 'true' ||
          tokenInfo?.email_verified === 'true',
        fullName: String(profile?.name || composedName || '').trim(),
        picture: profile?.picture,
      };
    } catch (error: any) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException(
        'Không thể xác thực Google OAuth 2.0 Access Token với máy chủ Google.',
      );
    }
  }

  /**
   * Xác thực trực tiếp Google ID Token (`credential`) với máy chủ Google (`oauth2.googleapis.com/tokeninfo`).
   */
  private async verifyGoogleIdToken(
    idToken: string,
  ): Promise<VerifiedGoogleProfile> {
    try {
      const tokenInfoRes = await axios.get(
        'https://oauth2.googleapis.com/tokeninfo',
        {
          params: { id_token: idToken },
          timeout: 10000,
        },
      );
      const info = tokenInfoRes.data;

      const validIssuers = [
        'https://accounts.google.com',
        'accounts.google.com',
      ];
      if (!validIssuers.includes(String(info?.iss || ''))) {
        throw new UnauthorizedException('Nguồn phát hành Google ID Token không hợp lệ.');
      }

      if (this.googleClientId && info?.aud !== this.googleClientId) {
        throw new UnauthorizedException(
          'Google ID Token không thuộc về ứng dụng này (Client ID không khớp).',
        );
      }

      const composedName = [info?.given_name, info?.family_name]
        .filter(Boolean)
        .join(' ')
        .trim();

      return {
        sub: String(info?.sub || ''),
        email: String(info?.email || '').trim().toLowerCase(),
        emailVerified:
          info?.email_verified === true || info?.email_verified === 'true',
        fullName: String(info?.name || composedName || '').trim(),
        picture: info?.picture,
      };
    } catch (error: any) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException(
        'Google ID Token không hợp lệ hoặc đã hết hạn.',
      );
    }
  }

  /**
   * Đổi Authorization Code sang Access Token / ID Token (khi sử dụng luồng Redirect có GOOGLE_CLIENT_SECRET).
   */
  private async exchangeAuthorizationCode(
    code: string,
    redirectUri?: string,
  ): Promise<VerifiedGoogleProfile> {
    if (!this.googleClientSecret) {
      throw new BadRequestException(
        'Máy chủ chưa cấu hình GOOGLE_CLIENT_SECRET cho luồng Authorization Code.',
      );
    }

    try {
      const body = new URLSearchParams({
        code,
        client_id: this.googleClientId,
        client_secret: this.googleClientSecret,
        redirect_uri: redirectUri || this.googleRedirectUri,
        grant_type: 'authorization_code',
      });

      const tokenRes = await axios.post(
        'https://oauth2.googleapis.com/token',
        body.toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 10000,
        },
      );

      const { access_token, id_token } = tokenRes.data || {};
      if (access_token) {
        return this.verifyGoogleAccessToken(access_token);
      }
      if (id_token) {
        return this.verifyGoogleIdToken(id_token);
      }

      throw new UnauthorizedException(
        'Phản hồi từ Google OAuth 2.0 không chứa token hợp lệ.',
      );
    } catch (error: any) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      throw new UnauthorizedException(
        'Không thể trao đổi mã ủy quyền (Authorization Code) với Google OAuth 2.0.',
      );
    }
  }

  /**
   * Đồng bộ hồ sơ người dùng đã xác thực từ Google OAuth 2.0 vào bảng `users` (MySQL),
   * tự động điền giá trị an toàn cho các cột bị khuyết (`username`, `password_hash`, `full_name`, `role`).
   */
  private async syncGoogleUserToDatabase(profile: VerifiedGoogleProfile) {
    if (!profile.email) {
      throw new BadRequestException(
        'Tài khoản Google không cung cấp địa chỉ email hợp lệ.',
      );
    }
    if (!profile.emailVerified) {
      throw new UnauthorizedException(
        'Địa chỉ email của tài khoản Google chưa được xác minh.',
      );
    }

    let user = await this.userRepo.findOne({
      where: { email: profile.email },
    });

    if (!user) {
      const safeUsername = await this.generateSafeUniqueUsername(
        profile.email,
        profile.sub,
      );
      const safeFullName = (profile.fullName || safeUsername).slice(0, 100);
      const safePasswordHash = this.createSafeOAuthPlaceholderPasswordHash(
        profile.sub,
      );

      user = this.userRepo.create({
        username: safeUsername,
        password_hash: safePasswordHash,
        email: profile.email.slice(0, 100),
        full_name: safeFullName,
        role: UserRole.USER,
        is_active: true,
        is_online: true,
        last_online: new Date(),
      });

      user = await this.userRepo.save(user);
    } else {
      if (!user.is_active) {
        throw new ForbiddenException(
          'Tài khoản của bạn đã bị khóa bởi Quản trị viên.',
        );
      }

      if (profile.fullName && profile.fullName.slice(0, 100) !== user.full_name) {
        user.full_name = profile.fullName.slice(0, 100);
      }
      user.is_online = true;
      user.last_online = new Date();
      user = await this.userRepo.save(user);
    }

    return this.buildTokenResponse(user);
  }

  async register(data: {
    username: string;
    password: string;
    email: string;
    full_name: string;
    role?: UserRole;
  }) {
    const cleanUsername = (data.username || '').trim();
    const cleanEmail = (data.email || '').trim().toLowerCase();
    const cleanFullName = (data.full_name || '').trim();

    if (!cleanUsername || !cleanEmail || !data.password || !cleanFullName) {
      throw new BadRequestException('Vui lòng điền đầy đủ thông tin đăng ký.');
    }

    const existing = await this.userRepo.findOne({
      where: [{ username: cleanUsername }, { email: cleanEmail }],
    });

    if (existing) {
      throw new ConflictException('Tên đăng nhập hoặc email đã tồn tại.');
    }

    const password_hash = this.hashPassword(data.password);

    const user = this.userRepo.create({
      username: cleanUsername,
      password_hash,
      email: cleanEmail,
      full_name: cleanFullName,
      role: UserRole.USER,
      is_active: true,
    });

    const saved = await this.userRepo.save(user);

    return {
      user_id: saved.user_id,
      username: saved.username,
      email: saved.email,
      full_name: saved.full_name,
      role: saved.role,
    };
  }

  async loginWithGoogle(payload: GoogleLoginPayload) {
    let verifiedProfile: VerifiedGoogleProfile;

    if (payload.code) {
      verifiedProfile = await this.exchangeAuthorizationCode(
        payload.code,
        payload.redirectUri,
      );
    } else if (payload.accessToken) {
      verifiedProfile = await this.verifyGoogleAccessToken(payload.accessToken);
    } else if (payload.idToken || payload.credential) {
      verifiedProfile = await this.verifyGoogleIdToken(
        (payload.idToken || payload.credential) as string,
      );
    } else {
      throw new BadRequestException(
        'Thiếu thông tin xác thực Google OAuth 2.0 (accessToken, idToken hoặc code).',
      );
    }

    return this.syncGoogleUserToDatabase(verifiedProfile);
  }

  async login(body: {
    username?: string;
    password?: string;
    email?: string;
  }) {
    const identifier = (body.username || body.email || '').trim();
    if (!identifier || !body.password) {
      throw new BadRequestException(
        'Vui lòng nhập đầy đủ tên đăng nhập/email và mật khẩu.',
      );
    }

    const user = await this.userRepo.findOne({
      where: [{ username: identifier }, { email: identifier.toLowerCase() }],
    });

    if (!user) {
      throw new UnauthorizedException('Thông tin đăng nhập không hợp lệ.');
    }

    if (!user.is_active) {
      throw new ForbiddenException(
        'Tài khoản của bạn đã bị khóa bởi Quản trị viên.',
      );
    }

    if (this.isGoogleOAuthOnlyPassword(user.password_hash)) {
      throw new UnauthorizedException(
        'Tài khoản này được liên kết với Google OAuth 2.0. Vui lòng nhấn "Đăng nhập với Google".',
      );
    }

    const isMatch = this.verifyPassword(body.password, user.password_hash);
    if (!isMatch) {
      throw new UnauthorizedException('Thông tin đăng nhập không hợp lệ.');
    }

    user.is_online = true;
    user.last_online = new Date();
    await this.userRepo.save(user);

    return this.buildTokenResponse(user);
  }

  async logout(userId: number) {
    await this.userRepo.update(
      { user_id: userId },
      { is_online: false, last_online: new Date() },
    );
    return { message: 'Đăng xuất thành công.' };
  }
}
