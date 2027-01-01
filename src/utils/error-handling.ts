export class BinanceError extends Error {
  constructor(
    message: string,
    public code?: string | number,
    public originalError?: Error
  ) {
    super(message);
    this.name = 'BinanceError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

// Failures raised before a request was signed and sent, so nothing can have executed.
export class RequestNotSentError extends Error {
  constructor(
    message: string,
    public originalError?: Error
  ) {
    super(message);
    this.name = 'RequestNotSentError';
  }
}

// binance-api-node puts Binance's own explanation in error.message.
function withDetail(summary: string, error: any): string {
  return error.message ? `${summary}: ${error.message}` : summary;
}

export function handleBinanceError(error: any): never {
  if (typeof error.code === 'number') {
    switch (error.code) {
      case -1000:
        throw new BinanceError('Unknown error occurred', error.code, error);
      case -1001:
        throw new BinanceError('Internal error; unable to process your request', error.code, error);
      case -1002:
        throw new BinanceError('You are not authorized to execute this request', error.code, error);
      case -1003:
        throw new BinanceError(withDetail('Too many requests; current limit is exceeded', error), error.code, error);
      case -1021:
        throw new BinanceError('Timestamp for this request is outside of the recvWindow', error.code, error);
      case -1022:
        throw new BinanceError('Signature for this request is not valid', error.code, error);
      case -2010:
        throw new BinanceError(withDetail('New order rejected', error), error.code, error);
      case -2011:
        throw new BinanceError(withDetail('Cancel rejected', error), error.code, error);
      default:
        throw new BinanceError(error.message || 'Binance API error', error.code, error);
    }
  }

  if (error.message) {
    throw new BinanceError(error.message, undefined, error);
  }

  throw new BinanceError('Unknown Binance API error', undefined, error);
}

export function sanitizeError(error: Error): string {
  return sanitizeText(error.message || 'Unknown error');
}

function sanitizeText(text: string): string {
  return text
    // Network errors quote the full signed request URL.
    .replace(/signature=[^&\s"']+/gi, 'signature=[REDACTED]')
    .replace(/API key/gi, '[API_KEY]')
    .replace(/Secret/gi, '[SECRET]')
    .replace(/signature/gi, '[SIGNATURE]');
}

export function logError(error: Error): void {
  const sanitizedMessage = sanitizeError(error);
  console.error(`[ERROR] ${error.name}: ${sanitizedMessage}`);

  if (error.stack && process.env.LOG_LEVEL === 'debug') {
    console.error(sanitizeText(error.stack));
  }
}