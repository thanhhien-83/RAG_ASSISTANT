import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateDocumentDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  user_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;

  @IsString()
  @IsNotEmpty({ message: 'Tên tệp (file_name) không được để trống.' })
  file_name: string;

  @IsString()
  @IsNotEmpty({ message: 'Đường dẫn tệp (file_path) không được để trống.' })
  file_path: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  file_size: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  total_pages: number;

  @IsOptional()
  @IsBoolean()
  is_indexed?: boolean;
}

