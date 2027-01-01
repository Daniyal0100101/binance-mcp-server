import assert from 'node:assert/strict';
import test from 'node:test';
import { marketDataTools } from '../src/tools/market-data.js';

interface ToolDefinition {
  name: string;
  handler: (client: any, args: unknown) => Promise<any>;
}

function getTool(name: string): ToolDefinition {
  const tool = (marketDataTools as ToolDefinition[]).find(candidate => candidate.name === name);
  assert.ok(tool, `Missing tool: ${name}`);
  return tool;
}

test('get_klines maps binance-api-node volume and trade fields', async () => {
  const client = {
    // Field names as returned by binance-api-node's candles().
    candles: async () => [{
      openTime: 1,
      open: '1',
      high: '2',
      low: '0.5',
      close: '1.5',
      volume: '148976.1',
      closeTime: 2,
      quoteVolume: '2434.19',
      trades: 308,
      baseAssetVolume: '1756.87',
      quoteAssetVolume: '28.46',
    }],
  };

  const result = await getTool('get_klines').handler(client, { symbol: 'BTCUSDT', interval: '1m' });
  assert.equal(result.data[0].quoteAssetVolume, '2434.19');
  assert.equal(result.data[0].numberOfTrades, 308);
  assert.equal(result.data[0].takerBuyBaseAssetVolume, '1756.87');
  assert.equal(result.data[0].takerBuyQuoteAssetVolume, '28.46');
});

test('tools without required parameters accept omitted arguments', async () => {
  const result = await getTool('get_server_time').handler({ time: async () => 1 }, undefined);
  assert.equal(result.serverTime, 1);
});
