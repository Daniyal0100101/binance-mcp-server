import assert from 'node:assert/strict';
import test from 'node:test';
import { BinanceError, handleBinanceError, logError, sanitizeError } from '../src/utils/error-handling.js';

test('network error messages remain actionable', () => {
  const error = Object.assign(new Error('socket reset'), { code: 'ECONNRESET' });

  assert.throws(
    () => handleBinanceError(error),
    (thrown: unknown) => thrown instanceof BinanceError && thrown.message === 'socket reset',
  );
});

test('Binance rejection reasons reach the caller', () => {
  // binance-api-node sets error.code and error.message, never error.msg.
  const cases = [
    [-1013, 'Filter failure: LOT_SIZE'],
    [-1121, 'Invalid symbol.'],
    [-2010, 'Account has insufficient balance for requested action.'],
    [-2011, 'Unknown order sent.'],
  ] as const;

  for (const [code, message] of cases) {
    assert.throws(
      () => handleBinanceError(Object.assign(new Error(message), { code })),
      (thrown: unknown) => thrown instanceof BinanceError && thrown.code === code && thrown.message.includes(message),
    );
  }
});

test('signed request URLs are redacted from messages and debug stacks', () => {
  const error = new Error('request to https://api.binance.com/api/v3/order?timestamp=1&signature=deadbeef failed');
  assert.doesNotMatch(sanitizeError(error), /deadbeef/);

  const originalConsoleError = console.error;
  const originalLogLevel = process.env.LOG_LEVEL;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => { lines.push(args.join(' ')); };
  process.env.LOG_LEVEL = 'debug';
  try {
    logError(error);
  } finally {
    console.error = originalConsoleError;
    if (originalLogLevel === undefined) {
      delete process.env.LOG_LEVEL;
    } else {
      process.env.LOG_LEVEL = originalLogLevel;
    }
  }

  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join('\n'), /deadbeef/);
});
