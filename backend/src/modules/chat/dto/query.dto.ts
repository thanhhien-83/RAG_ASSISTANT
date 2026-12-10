import { IsNotEmpty, IsString } from 'class-validator';

export class QueryDto {
  @IsString()
  @IsNotEmpty({ message: 'Nội dung câu hỏi không được để trống.' })
  query: string;
}

