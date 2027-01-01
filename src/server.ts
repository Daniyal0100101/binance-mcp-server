import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import Binance from 'binance-api-node';
import { getBinanceConfig, getServerConfig, validateEnvironment } from './config/binance.js';
import { logError, RequestNotSentError, sanitizeError } from './utils/error-handling.js';
import { marketDataTools } from './tools/market-data.js';
import { accountTools } from './tools/account.js';
import { tradingTools } from './tools/trading.js';
import { dustTools } from './tools/dust.js';

export class BinanceMCPServer {
  private server: Server;
  private binanceClient: ReturnType<typeof Binance>;
  private tools: Map<string, any>;

  constructor() {
    validateEnvironment();

    const config = getBinanceConfig();
    const serverConfig = getServerConfig();

    this.server = new Server({
      name: serverConfig.name,
      version: serverConfig.version,
    }, {
      capabilities: {
        tools: {},
      },
    });

    this.binanceClient = Binance({
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      httpBase: config.sandbox ? 'https://testnet.binance.vision' : 'https://api.binance.com',
      // binance-api-node has no client-level useServerTime option; it signs with
      // whatever getTime returns (or resolves to), so ask Binance for the time.
      // getTime is awaited before the signed request goes out, so a failure here
      // means the request was never sent.
      getTime: () => this.binanceClient.time().catch((error: any) => {
        throw new RequestNotSentError(
          `Could not read Binance server time (${error?.message || 'no response from Binance'})`,
          error
        );
      }),
    } as any);

    this.tools = new Map();
    this.setupTools();
    this.setupHandlers();
  }

  private setupTools(): void {
    const allTools = [
      ...marketDataTools,
      ...accountTools,
      ...tradingTools,
      ...dustTools,
    ];

    for (const tool of allTools) {
      this.tools.set(tool.name, tool);
    }
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = Array.from(this.tools.values()).map(tool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));

      return { tools };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      const tool = this.tools.get(name);
      if (!tool) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: `Unknown tool: ${name}`,
              }, null, 2),
            },
          ],
          isError: true,
        };
      }

      try {
        const result = await tool.handler(this.binanceClient, args);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (error) {
        logError(error as Error);

        const message = error instanceof Error
          ? sanitizeError(error)
          : 'Unknown error occurred';

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: message,
              }, null, 2),
            },
          ],
          isError: true,
        };
      }
    });
  }

  public async start(): Promise<void> {
    const transport = new StdioServerTransport();
    console.error(`Binance MCP Server started with ${this.tools.size} tools`);
    await this.server.connect(transport);
  }

  public getServer(): Server {
    return this.server;
  }
}