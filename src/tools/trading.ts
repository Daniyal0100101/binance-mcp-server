import {
  PlaceOrderSchema,
  TestOrderSchema,
  CancelOrderSchema,
  CancelAllOrdersSchema,
  GetOrderSchema,
} from '../types/mcp.js';
import {
  validateInput,
  validateSymbol,
  validateQuantity,
  validatePrice,
  validateStopPrice,
} from '../utils/validation.js';
import { BinanceError, handleBinanceError, RequestNotSentError, sanitizeError } from '../utils/error-handling.js';
import { withRetry } from '../utils/retry.js';
import { getNetworkMode } from '../config/binance.js';

function validateAndWarnMainnet(): string {
  const networkMode = getNetworkMode();
  if (networkMode === 'mainnet') {
    console.warn('⚠️  WARNING: Trading on MAINNET with REAL money!');
  }
  return networkMode;
}

const ORDER_TYPES_REQUIRING_PRICE = ['LIMIT', 'STOP_LOSS_LIMIT', 'TAKE_PROFIT_LIMIT', 'LIMIT_MAKER'];
const ORDER_TYPES_REQUIRING_TIME_IN_FORCE = ['LIMIT', 'STOP_LOSS_LIMIT', 'TAKE_PROFIT_LIMIT'];
const ORDER_TYPES_REQUIRING_STOP_PRICE = ['STOP_LOSS', 'STOP_LOSS_LIMIT', 'TAKE_PROFIT', 'TAKE_PROFIT_LIMIT'];

function validateOrderParams(input: any): void {
  validateSymbol(input.symbol);
  validateQuantity(input.quantity);

  if (ORDER_TYPES_REQUIRING_PRICE.includes(input.type) && !input.price) {
    throw new Error(`Price is required for ${input.type} orders`);
  }

  if (ORDER_TYPES_REQUIRING_STOP_PRICE.includes(input.type) && !input.stopPrice) {
    throw new Error(`Stop price is required for ${input.type} orders`);
  }

  if (input.price) {
    validatePrice(input.price as string);
  }

  if (input.stopPrice) {
    validateStopPrice(input.stopPrice as string);
  }
}

function buildOrderParams(input: any): any {
  const params: any = {
    symbol: input.symbol,
    side: input.side,
    type: input.type,
    quantity: input.quantity,
  };

  if (input.price) {
    params.price = input.price;
  }

  if (input.stopPrice) {
    params.stopPrice = input.stopPrice;
  }

  if (ORDER_TYPES_REQUIRING_TIME_IN_FORCE.includes(input.type)) {
    params.timeInForce = input.timeInForce || 'GTC';
  }

  return params;
}

// Binance codes that mean the request may still have been executed.
const UNKNOWN_EXECUTION_CODES = [-1000, -1001, -1006, -1007];

function handlePlaceOrderError(error: any, symbol: string): never {
  // A failure before the order was sent (such as the server-time lookup) placed nothing.
  if (error instanceof RequestNotSentError) {
    handleBinanceError(error);
  }

  // Errors without a numeric Binance code are network or gateway failures.
  if (typeof error?.code !== 'number' || UNKNOWN_EXECUTION_CODES.includes(error.code)) {
    throw new BinanceError(
      `Order status unknown (${error?.message || 'no response from Binance'}). ` +
      `The order may have been placed. Check get_open_orders and get_order_history for ${symbol} before placing it again.`,
      error?.code,
      error
    );
  }

  handleBinanceError(error);
}

export const tradingTools = [
  {
    name: 'place_order',
    description: 'Place a new order on Binance (supports MARKET, LIMIT, STOP_LOSS, STOP_LOSS_LIMIT, TAKE_PROFIT, TAKE_PROFIT_LIMIT, LIMIT_MAKER)',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Trading pair symbol, e.g. BTCUSDT',
        },
        side: {
          type: 'string',
          enum: ['BUY', 'SELL'],
          description: 'Order side: BUY or SELL',
        },
        type: {
          type: 'string',
          enum: ['MARKET', 'LIMIT', 'STOP_LOSS', 'STOP_LOSS_LIMIT', 'TAKE_PROFIT', 'TAKE_PROFIT_LIMIT', 'LIMIT_MAKER'],
          description: 'Order type',
        },
        quantity: {
          type: 'string',
          description: 'Order quantity (amount of base asset)',
        },
        price: {
          type: 'string',
          description: 'Order price (required for LIMIT, STOP_LOSS_LIMIT, TAKE_PROFIT_LIMIT)',
        },
        stopPrice: {
          type: 'string',
          description: 'Stop price (required for STOP_LOSS, STOP_LOSS_LIMIT, TAKE_PROFIT, TAKE_PROFIT_LIMIT)',
        },
        timeInForce: {
          type: 'string',
          enum: ['GTC', 'IOC', 'FOK'],
          description: 'Time in force: GTC (Good-Til-Cancelled, default), IOC (Immediate-Or-Cancel), or FOK (Fill-Or-Kill)',
        },
      },
      required: ['symbol', 'side', 'type', 'quantity'],
    },
    handler: async (binanceClient: any, args: unknown) => {
      const networkMode = validateAndWarnMainnet();

      const input = validateInput(PlaceOrderSchema, args);
      validateOrderParams(input);

      try {
        const orderParams = buildOrderParams(input);
        const orderResult = await binanceClient.order(orderParams);

        return {
          symbol: orderResult.symbol,
          orderId: orderResult.orderId,
          orderListId: orderResult.orderListId,
          clientOrderId: orderResult.clientOrderId,
          transactTime: orderResult.transactTime,
          price: orderResult.price,
          origQty: orderResult.origQty,
          executedQty: orderResult.executedQty,
          cummulativeQuoteQty: orderResult.cummulativeQuoteQty,
          status: orderResult.status,
          timeInForce: orderResult.timeInForce,
          type: orderResult.type,
          side: orderResult.side,
          fills: orderResult.fills || [],
          network: networkMode,
          timestamp: Date.now(),
        };
      } catch (error) {
        handlePlaceOrderError(error, input.symbol);
      }
    },
  },

  {
    name: 'test_order',
    description: 'Test order creation without actually placing it. Validates parameters and checks if the order would be accepted.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Trading pair symbol, e.g. BTCUSDT',
        },
        side: {
          type: 'string',
          enum: ['BUY', 'SELL'],
          description: 'Order side: BUY or SELL',
        },
        type: {
          type: 'string',
          enum: ['MARKET', 'LIMIT', 'STOP_LOSS', 'STOP_LOSS_LIMIT', 'TAKE_PROFIT', 'TAKE_PROFIT_LIMIT', 'LIMIT_MAKER'],
          description: 'Order type',
        },
        quantity: {
          type: 'string',
          description: 'Order quantity',
        },
        price: {
          type: 'string',
          description: 'Order price (required for LIMIT-type orders)',
        },
        stopPrice: {
          type: 'string',
          description: 'Stop price (required for stop-type orders)',
        },
        timeInForce: {
          type: 'string',
          enum: ['GTC', 'IOC', 'FOK'],
          description: 'Time in force',
        },
      },
      required: ['symbol', 'side', 'type', 'quantity'],
    },
    handler: async (binanceClient: any, args: unknown) => {
      const input = validateInput(TestOrderSchema, args);
      validateOrderParams(input);

      try {
        const orderParams = buildOrderParams(input);
        await withRetry(() => binanceClient.orderTest(orderParams));

        return {
          symbol: input.symbol,
          side: input.side,
          type: input.type,
          quantity: input.quantity,
          price: input.price || null,
          stopPrice: input.stopPrice || null,
          timeInForce: orderParams.timeInForce || null,
          status: 'TEST_PASSED',
          message: 'Order would be accepted. No actual order was placed.',
          timestamp: Date.now(),
        };
      } catch (error) {
        handleBinanceError(error);
      }
    },
  },

  {
    name: 'get_order',
    description: 'Get details of a specific order by order ID',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Trading pair symbol, e.g. BTCUSDT',
        },
        orderId: {
          type: 'number',
          description: 'Order ID',
        },
      },
      required: ['symbol', 'orderId'],
    },
    handler: async (binanceClient: any, args: unknown) => {
      const input = validateInput(GetOrderSchema, args);
      validateSymbol(input.symbol);

      try {
        const order = await withRetry(() => binanceClient.getOrder({
          symbol: input.symbol,
          orderId: input.orderId,
        }));

        return {
          symbol: order.symbol,
          orderId: order.orderId,
          orderListId: order.orderListId,
          clientOrderId: order.clientOrderId,
          price: order.price,
          origQty: order.origQty,
          executedQty: order.executedQty,
          cummulativeQuoteQty: order.cummulativeQuoteQty,
          status: order.status,
          timeInForce: order.timeInForce,
          type: order.type,
          side: order.side,
          stopPrice: order.stopPrice,
          icebergQty: order.icebergQty,
          time: order.time,
          updateTime: order.updateTime,
          isWorking: order.isWorking,
          origQuoteOrderQty: order.origQuoteOrderQty,
          timestamp: Date.now(),
        };
      } catch (error) {
        handleBinanceError(error);
      }
    },
  },

  {
    name: 'cancel_order',
    description: 'Cancel a specific order by order ID',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Trading pair symbol, e.g. BTCUSDT',
        },
        orderId: {
          type: 'number',
          description: 'Order ID',
        },
      },
      required: ['symbol', 'orderId'],
    },
    handler: async (binanceClient: any, args: unknown) => {
      const networkMode = validateAndWarnMainnet();

      const input = validateInput(CancelOrderSchema, args);
      validateSymbol(input.symbol);

      try {
        const cancelResult = await binanceClient.cancelOrder({
          symbol: input.symbol,
          orderId: input.orderId,
        });

        return {
          symbol: cancelResult.symbol,
          origClientOrderId: cancelResult.origClientOrderId,
          orderId: cancelResult.orderId,
          orderListId: cancelResult.orderListId,
          clientOrderId: cancelResult.clientOrderId,
          price: cancelResult.price,
          origQty: cancelResult.origQty,
          executedQty: cancelResult.executedQty,
          cummulativeQuoteQty: cancelResult.cummulativeQuoteQty,
          status: cancelResult.status,
          timeInForce: cancelResult.timeInForce,
          type: cancelResult.type,
          side: cancelResult.side,
          network: networkMode,
          timestamp: Date.now(),
        };
      } catch (error) {
        handleBinanceError(error);
      }
    },
  },

  {
    name: 'cancel_all_orders',
    description: 'Cancel all open orders for a trading pair, or all open orders across all pairs if no symbol is provided',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Trading pair symbol. If omitted, cancels all open orders across all pairs',
        },
      },
      required: [],
    },
    handler: async (binanceClient: any, args: unknown) => {
      const networkMode = validateAndWarnMainnet();

      const input = validateInput(CancelAllOrdersSchema, args);

      if (input.symbol) {
        validateSymbol(input.symbol);
      }

      try {
        // Binance only cancels per symbol, so find the pairs that have open orders first.
        let symbols: string[];
        if (input.symbol) {
          symbols = [input.symbol];
        } else {
          const openOrders = await withRetry(() => binanceClient.openOrders({}));
          symbols = [...new Set<string>(openOrders.map((order: any) => order.symbol))];
        }

        const results: any[] = [];
        const failed: { symbol: string; error: string }[] = [];
        for (const symbol of symbols) {
          try {
            results.push(...[await binanceClient.cancelOpenOrders({ symbol })].flat());
          } catch (error) {
            if (symbols.length === 1) {
              throw error;
            }
            failed.push({ symbol, error: sanitizeError(error as Error) });
          }
        }

        // An OCO cancellation returns one order-list summary; the cancelled orders
        // themselves are in orderReports.
        const cancelled = results.flatMap((result: any) =>
          Array.isArray(result?.orderReports) ? result.orderReports : [result]
        );

        return {
          symbol: input.symbol || 'ALL',
          cancelledOrders: cancelled.map((result: any) => ({
            symbol: result.symbol,
            origClientOrderId: result.origClientOrderId,
            orderId: result.orderId,
            orderListId: result.orderListId,
            clientOrderId: result.clientOrderId,
            price: result.price,
            origQty: result.origQty,
            executedQty: result.executedQty,
            cummulativeQuoteQty: result.cummulativeQuoteQty,
            status: result.status,
            timeInForce: result.timeInForce,
            type: result.type,
            side: result.side,
          })),
          count: cancelled.length,
          ...(failed.length > 0 ? { failed } : {}),
          network: networkMode,
          timestamp: Date.now(),
        };
      } catch (error) {
        handleBinanceError(error);
      }
    },
  },
];