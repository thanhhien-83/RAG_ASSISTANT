import { IsBoolean, IsOptional } from 'class-validator';

export class LockUserDto {
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

