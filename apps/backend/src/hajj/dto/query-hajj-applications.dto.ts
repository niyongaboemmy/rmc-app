import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { HajjApplicationStatus } from '../entities/hajj-application.entity';

export class QueryHajjApplicationsDto {
  @IsOptional()
  @IsEnum(HajjApplicationStatus)
  status?: HajjApplicationStatus;

  /** Matches application number, full name, phone or passport number. */
  @IsOptional()
  @IsString()
  @MaxLength(150)
  search?: string;

  /** Received on or after / on or before this day (Rwanda time), both included. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateFrom must be a date in the form YYYY-MM-DD' })
  dateFrom?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateTo must be a date in the form YYYY-MM-DD' })
  dateTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
