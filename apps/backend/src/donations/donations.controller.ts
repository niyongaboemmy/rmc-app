import { Controller, Get, Post, Body, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { DonationsService } from './donations.service';
import { CreateDonationDto } from './dto/create-donation.dto';
import { CreateDonationCartDto } from './dto/create-donation-cart.dto';

@ApiTags('Donations')
@Controller('donations')
export class DonationsController {
  constructor(private readonly service: DonationsService) {}

  @Get('campaigns')
  @Public()
  @ApiOperation({ summary: 'List active donation programs for the public donate page' })
  listCampaigns() {
    return this.service.listPublicCampaigns();
  }

  @Post()
  @Public()
  @ApiOperation({ summary: 'Record a donation made from the public donate page' })
  create(@Body() dto: CreateDonationDto, @CurrentUser('id') userId: string | undefined) {
    return this.service.create(dto, userId ?? null);
  }

  @Post('cart')
  @Public()
  @ApiOperation({
    summary: 'Record a basket of donations settled by a single payment (enables card/bank)',
  })
  createCart(@Body() dto: CreateDonationCartDto, @CurrentUser('id') userId: string | undefined) {
    return this.service.createCart(dto.items, userId ?? null, dto.channel ?? 'momo');
  }

  // Each call can put a payment prompt on someone's phone, so it is rationed
  // far below the global limit: a donor needs one or two retries, not a stream.
  @Post('cart/:transactionId/prompt')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({
    summary: 'Send the Mobile Money prompt again for a basket that is still unpaid',
  })
  resendCartPrompt(
    @Param('transactionId') transactionId: string,
  ): ReturnType<DonationsService['resendCartPrompt']> {
    return this.service.resendCartPrompt(transactionId);
  }

  // Declared before `:id/status`, which would otherwise claim the path.
  // Rationed: a receipt is checked once or twice, and the number is not meant
  // to be guessed at.
  @Get('receipts/:reference')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({
    summary: 'Public authenticity check for a donation receipt (no donor details)',
  })
  verifyReceipt(
    @Param('reference') reference: string,
  ): ReturnType<DonationsService['verifyReceipt']> {
    return this.service.verifyReceipt(reference);
  }

  @Get(':id/status')
  @Public()
  @ApiOperation({
    summary:
      'Re-check a pending donation against the payment gateway and return its current status',
  })
  checkStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.refreshPaymentStatus(id);
  }
}
