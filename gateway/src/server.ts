import { config } from "./config.js";
import { createApp } from "./app.js";
import { logStartupWalletCheck } from "./services/wallets.js";

const app = createApp();
app.listen(config.port, "0.0.0.0", () => {
  console.log(`[schrodingers-stash-gateway] listening on http://0.0.0.0:${config.port} (${config.caip2Network})`);
  void logStartupWalletCheck();
});
