// Entry point for the Launch Sniper bot (agent-fun/replay/v2).
// The grader runs `node /bot/main.ts` under Node 22 with type stripping.
// The strategy lives in strategy.ts; the transport shim is vendored in vendor/.

import { runBot } from "./vendor/makefun-bot.ts";
import { createStrategy, DEFAULT_PARAMS } from "./strategy.ts";

const bot = createStrategy(DEFAULT_PARAMS);
await runBot(bot);
