import assert from 'node:assert/strict';
import test from 'node:test';
import { dustTools } from '../src/tools/dust.js';
import { tradingTools } from '../src/tools/trading.js';
import { BinanceMCPServer } from '../src/server.js';
import { RequestNotSentError } from '../src/utils/error-handling.js';

interface ToolDefinition {
  name: string;
  handler: (client: any, args: unknown) => Promise<any>;
}

function getTool(tools: ToolDefinition[], name: string): ToolDefinition {
  const tool = tools.find(candidate => candidate.name === name);
  assert.ok(tool, `Missing tool: ${name}`);
  return tool;
}

function networkError(): Error & { code: string } {
  return Object.assign(new Error('socket reset'), { code: 'ECONNRESET' });
}

process.env.BINANCE_TESTNET = 'true';
process.env.BINANCE_API_KEY = 'test-key';
process.env.BINANCE_API_SECRET = 'test-secret';

test('LIMIT_MAKER requires a price before calling Binance', async () => {
  let calls = 0;
  const client = {
    orderTest: async () => {
      calls += 1;
    },
  };

  await assert.rejects(
    getTool(tradingTools, 'test_order').handler(client, {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT_MAKER',
      quantity: '0.001',
    }),
    /Price is required for LIMIT_MAKER orders/,
  );
  assert.equal(calls, 0);
});

test('LIMIT_MAKER omits timeInForce', async () => {
  let sentParams: Record<string, unknown> | undefined;
  const client = {
    orderTest: async (params: Record<string, unknown>) => {
      sentParams = params;
    },
  };

  await getTool(tradingTools, 'test_order').handler(client, {
    symbol: 'BTCUSDT',
    side: 'BUY',
    type: 'LIMIT_MAKER',
    quantity: '0.001',
    price: '10000',
  });

  assert.deepEqual(sentParams, {
    symbol: 'BTCUSDT',
    side: 'BUY',
    type: 'LIMIT_MAKER',
    quantity: '0.001',
    price: '10000',
  });
});

const orderCases = [
  { type: 'MARKET', expected: {} },
  { type: 'LIMIT', price: '100', expected: { price: '100', timeInForce: 'GTC' } },
  { type: 'STOP_LOSS', stopPrice: '90', expected: { stopPrice: '90' } },
  { type: 'STOP_LOSS_LIMIT', price: '89', stopPrice: '90', expected: { price: '89', stopPrice: '90', timeInForce: 'GTC' } },
  { type: 'TAKE_PROFIT', stopPrice: '110', expected: { stopPrice: '110' } },
  { type: 'TAKE_PROFIT_LIMIT', price: '111', stopPrice: '110', expected: { price: '111', stopPrice: '110', timeInForce: 'GTC' } },
  { type: 'LIMIT_MAKER', price: '100', expected: { price: '100' } },
] as const;

for (const orderCase of orderCases) {
  test(`test_order builds valid ${orderCase.type} parameters`, async () => {
    let captured: Record<string, unknown> | undefined;
    const client = {
      orderTest: async (params: Record<string, unknown>) => {
        captured = params;
      },
    };

    await getTool(tradingTools, 'test_order').handler(client, {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: orderCase.type,
      quantity: '0.001',
      ...('price' in orderCase ? { price: orderCase.price } : {}),
      ...('stopPrice' in orderCase ? { stopPrice: orderCase.stopPrice } : {}),
    });

    assert.deepEqual(captured, {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: orderCase.type,
      quantity: '0.001',
      ...orderCase.expected,
    });
  });
}

const mutationCases = [
  {
    name: 'place_order',
    method: 'order',
    args: {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'MARKET',
      quantity: '0.001',
    },
  },
  {
    name: 'cancel_order',
    method: 'cancelOrder',
    args: { symbol: 'BTCUSDT', orderId: 1 },
  },
  {
    name: 'cancel_all_orders',
    method: 'cancelOpenOrders',
    args: { symbol: 'BTCUSDT' },
  },
] as const;

for (const mutation of mutationCases) {
  test(`${mutation.name} does not replay an ambiguous failed mutation`, async () => {
    let calls = 0;
    const client = {
      [mutation.method]: async () => {
        calls += 1;
        throw networkError();
      },
    };

    await assert.rejects(getTool(tradingTools, mutation.name).handler(client, mutation.args));
    assert.equal(calls, 1);
  });
}

test('convert_dust_to_bnb does not replay an ambiguous failed mutation', async () => {
  let calls = 0;
  const client = {
    dustTransfer: async () => {
      calls += 1;
      throw networkError();
    },
  };

  await assert.rejects(
    getTool(dustTools, 'convert_dust_to_bnb').handler(client, { assets: ['BTC'] }),
  );
  assert.equal(calls, 1);
});

const marketOrder = { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.001' };

const ambiguousErrors = [
  networkError(),
  Object.assign(new Error('Timeout waiting for response from backend server.'), { code: -1007 }),
  new Error('502 Bad Gateway'),
];

for (const error of ambiguousErrors) {
  test(`place_order warns that the order may exist after "${error.message}"`, async () => {
    const client = { order: async () => { throw error; } };
    await assert.rejects(
      getTool(tradingTools, 'place_order').handler(client, marketOrder),
      /Order status unknown \(.*Check get_open_orders and get_order_history for BTCUSDT/,
    );
  });
}

test('place_order reports a definite rejection as rejected', async () => {
  const client = {
    order: async () => {
      throw Object.assign(new Error('Account has insufficient balance for requested action.'), { code: -2010 });
    },
  };
  await assert.rejects(
    getTool(tradingTools, 'place_order').handler(client, marketOrder),
    /^BinanceError: New order rejected: Account has insufficient balance/,
  );
});

test('place_order reports a failed server-time lookup as a definite failure', async () => {
  const server = new BinanceMCPServer() as any;
  // The getTime callback calls binanceClient.time(), so stub that: no request leaves.
  server.binanceClient.time = async () => {
    throw networkError();
  };

  // getTime is awaited before the signed request goes out, so nothing was sent.
  const timeFailure = await server.binanceClient.accountInfo({}).then(
    () => undefined,
    (error: unknown) => error,
  );
  assert.ok(timeFailure instanceof RequestNotSentError);

  const client = { order: async () => { throw timeFailure; } };
  await assert.rejects(
    getTool(tradingTools, 'place_order').handler(client, marketOrder),
    (error: Error) => {
      assert.match(error.message, /Could not read Binance server time/);
      assert.doesNotMatch(error.message, /may have been placed/);
      return true;
    },
  );
});

test('cancel_all_orders without a symbol cancels each pair that has open orders', async () => {
  const cancelled: string[] = [];
  const client = {
    openOrders: async () => [{ symbol: 'BTCUSDT' }, { symbol: 'ETHBTC' }, { symbol: 'BTCUSDT' }],
    cancelOpenOrders: async ({ symbol }: { symbol: string }) => {
      cancelled.push(symbol);
      if (symbol === 'BTCUSDT') {
        throw networkError();
      }
      return [{ symbol, orderId: 1 }, { symbol, orderId: 2 }];
    },
  };

  const result = await getTool(tradingTools, 'cancel_all_orders').handler(client, {});
  assert.deepEqual(cancelled, ['BTCUSDT', 'ETHBTC']);
  assert.equal(result.count, 2);
  assert.deepEqual(result.failed, [{ symbol: 'BTCUSDT', error: 'socket reset' }]);
});

test('cancel_all_orders counts the legs of a cancelled OCO order', async () => {
  const client = {
    cancelOpenOrders: async ({ symbol }: { symbol: string }) => [{
      orderListId: 7,
      contingencyType: 'OCO',
      listStatusType: 'ALL_DONE',
      listOrderStatus: 'ALL_DONE',
      symbol,
      orders: [{ symbol, orderId: 11 }, { symbol, orderId: 12 }],
      orderReports: [
        { symbol, orderId: 11, orderListId: 7, status: 'CANCELED', side: 'SELL' },
        { symbol, orderId: 12, orderListId: 7, status: 'CANCELED', side: 'BUY' },
      ],
    }],
  };

  const result = await getTool(tradingTools, 'cancel_all_orders').handler(client, { symbol: 'BTCUSDT' });
  assert.equal(result.count, 2);
  assert.deepEqual(
    result.cancelledOrders.map((order: any) => order.orderId),
    [11, 12],
  );
});

test('get_dust_assets asks for convertible assets, not the conversion history', async () => {
  const requests: unknown[][] = [];
  const client = {
    privateRequest: async (...args: unknown[]) => {
      requests.push(args);
      return { details: [] };
    },
  };

  await getTool(dustTools, 'get_dust_assets').handler(client, {});
  assert.deepEqual(requests, [['POST', '/sapi/v1/asset/dust-btc', {}]]);
});
