import type { Env } from "./env";
import { app } from "./app";
import { refreshAppleSubscriptions, runPriceCheck } from "./jobs/priceCheck";

const APPLE_REFRESH_HOUR_UTC = 6;

export default {
  fetch: app.fetch,

  /**
   * Hourly Cron Trigger (wrangler.jsonc `triggers.crons`). The first run of the day refreshes
   * App Store statuses; the others work through the price alerts that are due. They are separate
   * runs because each one uses most of a Workers Free invocation's 50 subrequests.
   */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const appleRun = new Date(controller.scheduledTime).getUTCHours() === APPLE_REFRESH_HOUR_UTC;
    ctx.waitUntil(
      (appleRun ? refreshAppleSubscriptions(env) : runPriceCheck(env)).then((stats) =>
        console.log("Scheduled job finished", JSON.stringify(stats)),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
