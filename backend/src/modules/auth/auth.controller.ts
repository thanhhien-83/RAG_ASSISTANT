import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Res,
  UseGuards,
  Request,
  ForbiddenException,
} from '@nestjs/common';
import { Response } from 'express';
import { AuthService, GoogleLoginPayload } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UserRole } from '../../entities/user.entity';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(
    @Body()
    body: {
      username: string;
      password: string;
      email: string;
      full_name: string;
      role?: UserRole;
    },
  ) {
    return this.authService.register(body);
  }

  @Post('login')
  async login(
    @Body()
    body: {
      username?: string;
      password?: string;
      email?: string;
    },
  ) {
    return this.authService.login(body);
  }

  @Get('google/config')
  getGoogleConfig() {
    return this.authService.getGoogleOAuthPublicConfig();
  }

  @Get('google/login')
  redirectToGoogle(@Res() res: Response) {
    const url = this.authService.buildGoogleAuthorizationUrl();
    return res.redirect(url);
  }

  @Get('google/callback')
  async handleGoogleCallback(
    @Query('code') code: string,
    @Query('error') oauthError: string,
    @Res() res: Response,
  ) {
    const frontendUrl = this.authService.getFrontendUrl();

    if (oauthError || !code) {
      return res.redirect(
        `${frontendUrl}/login?oauth_error=${encodeURIComponent(oauthError || 'GOOGLE_ACCESS_DENIED')}`,
      );
    }

    try {
      const result = await this.authService.loginWithGoogle({ code });
      return res.redirect(
        `${frontendUrl}/login?oauth_token=${encodeURIComponent(result.access_token)}`,
      );
    } catch (err: any) {
      if (err instanceof ForbiddenException) {
        return res.redirect(`${frontendUrl}/login?oauth_error=ACCOUNT_LOCKED`);
      }
      return res.redirect(
        `${frontendUrl}/login?oauth_error=${encodeURIComponent(err?.message || 'GOOGLE_AUTH_FAILED')}`,
      );
    }
  }

  @Post('google')
  async googleLogin(@Body() body: GoogleLoginPayload) {
    return this.authService.loginWithGoogle(body);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(@Request() req: any) {
    return this.authService.logout(req.user.user_id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  getProfile(@Request() req: any) {
    return req.user;
  }
}
