// Cloudflare entry point. Deliver is reachable only through the Worker's own SELF binding:
// each call is a separate invocation with its own outgoing request budget.
import {WorkerEntrypoint} from "cloudflare:workers";
import app,{deliverBatch} from "./worker.mjs";

export class Deliver extends WorkerEntrypoint {
  async run(){
    return deliverBatch(this.env,Number(this.env.DELIVERY_BATCH)||40);
  }
}
export default app;
