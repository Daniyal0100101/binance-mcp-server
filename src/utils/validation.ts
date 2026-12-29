import { z } from 'zod';

export function validateInput<T>(schema: z.ZodSchema<T>, input: unknown): T {
  try {
    // MCP clients may omit `arguments` for tools without required parameters.
    return schema.parse(input ?? {});
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issues = error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join(', ');
      throw new Error(`Validation error: ${issues}`, { cause: error });
    }
    throw error;
  }
}

/**
 * Validates a Binance trading pair symbol.
 * Accepts standard symbols like BTCUSDT, ETHUSDT, etc.
 * Also accepts numeric prefixes (1000SATSUSDT), one-letter bases (SUSDT, SBTC)
 * and quote assets ending in a digit (BTCUSD1).
 */
export function isValidSymbol(symbol: string): boolean {
  return /^[A-Z0-9]{4,}$/.test(symbol);
}

export function validateSymbol(symbol: string): void {
  if (!isValidSymbol(symbol)) {
    throw new Error(`Invalid symbol format: ${symbol}. Expected format like BTCUSDT, ETHBTC, 1000SATSUSDT`);
  }
}

export function validateQuantity(quantity: string): void {
  if (!isPositiveDecimal(quantity)) {
    throw new Error(`Invalid quantity: ${quantity}. Must be a positive number`);
  }
}

export function validatePrice(price: string): void {
  if (!isPositiveDecimal(price)) {
    throw new Error(`Invalid price: ${price}. Must be a positive number`);
  }
}

export function validateStopPrice(stopPrice: string): void {
  if (!isPositiveDecimal(stopPrice)) {
    throw new Error(`Invalid stop price: ${stopPrice}. Must be a positive number`);
  }
}

function isPositiveDecimal(value: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0;
}