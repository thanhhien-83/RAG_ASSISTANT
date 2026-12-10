import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class TroubleshootDto {
  @IsInt()
  @Min(1)
  @Max(4)
  phase: number;

  @IsString()
  @IsNotEmpty({ message: 'Triệu chứng lỗi không được để trống.' })
  symptom: string;

  @IsOptional()
  @IsString()
  additionalContext?: string;

  @IsOptional()
  @IsString()
  additional_context?: string;

  @IsOptional()
  @IsString()
  checkOutput?: string;

  @IsOptional()
  @IsString()
  check_output?: string;

  @IsOptional()
  @IsString()
  remediationResults?: string;

  @IsOptional()
  @IsString()
  remediation_results?: string;

  @IsOptional()
  @IsArray()
  checkedPlanIds?: number[];

  @IsOptional()
  @IsArray()
  checked_plan_ids?: number[];

  @IsOptional()
  @IsInt()
  cycleNumber?: number;

  @IsOptional()
  @IsInt()
  cycle_number?: number;
}

