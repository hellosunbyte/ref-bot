import type { LoggerService } from '@nestjs/common';

function redact(value: string) {
  return value
    .replace(/\b\d+:[A-Za-z0-9_-]{16,}\b/g, '[bot token redacted]')
    .replace(
      /((?:postgres(?:ql)?|rediss?):\/\/)[^@\s]+@/g,
      '$1[credentials redacted]@',
    );
}

// JSON lines can be filtered by the host's log tools. Avoid serializing raw
// objects: exceptions and HTTP objects can contain credentials or initData.
export class JsonLogger implements LoggerService {
  private write(level: string, message: unknown, context?: unknown) {
    const entry = {
      time: new Date().toISOString(),
      level,
      message: redact(
        typeof message === 'string'
          ? message
          : message instanceof Error
            ? message.name === 'EnvironmentError'
              ? message.message
              : message.name
            : 'Object details omitted',
      ),
      ...(typeof context === 'string' ? { context: redact(context) } : {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') console.error(line);
    else console.log(line);
  }
  log(message: unknown, context?: string) {
    this.write('info', message, context);
  }
  warn(message: unknown, context?: string) {
    this.write('warn', message, context);
  }
  error(message: unknown, _stack?: string, context?: string) {
    this.write('error', message, context);
  }
  debug(message: unknown, context?: string) {
    this.write('debug', message, context);
  }
  verbose(message: unknown, context?: string) {
    this.write('debug', message, context);
  }
}
