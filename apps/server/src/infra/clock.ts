import { Injectable } from '@nestjs/common';

// Tests replace this provider to move time forward without waiting for hours.
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
