import type { Auth } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./functions";
import { project } from "./project";
import { version } from "./version";

// Mia, with 40 credits and two projects the server made for her: "Space cat
// game" and "Maths quiz", neither built yet. It's internal code with no
// identity, so it can't act as Mia: it creates the projects by the server's
// start event, IMPORT, and history says the server did. Building one is
// Mia's to do, as `--identity '{"subject":"mia"}'` (the README shows how).
//   npx convex run seed:seed
export const seed = internalMutation({
  args: {},
  returns: v.union(v.null(), v.object({ accountId: v.id("accounts"), projects: v.record(v.string(), v.id("projects")) })),
  handler: async (ctx) => {
    if (await ctx.db.query("accounts").first()) return null;
    const accountId = await ctx.db.insert("accounts", { subject: "mia", name: "Mia", credits: 40 });
    const projects: Record<string, Id<"projects">> = {};
    for (const name of ["Space cat game", "Maths quiz"]) {
      const result = await project.create(ctx, { accountId, name, nextNumber: 1 }, { type: "IMPORT" });
      if (result.status !== "done") throw new Error(`Couldn't import ${name}: ${result.reasons.join(" ")}`);
      projects[name] = result.id;
    }
    return { accountId, projects };
  },
});

// A spread for the viewer (viewer/, at the repo root): four kids and a dozen
// projects at different points, each brought there by the machines' real
// events, so their history and timers are real. Three were never built (Noah
// can't afford his), one is building and one is editing right now with the
// 20-second watchdog running, four are ready (one edited, one after a retry,
// one promoted back), one failed, and two were deleted (one mid-build).
//   npx convex run seed:reset && npx convex run seed:spread
// Twenty seconds on, the two live builds have timed out. `seed:kick` starts
// them again.
export const spread = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (await ctx.db.query("accounts").first()) return null;
    const kid = async (name: string, credits: number) => ({ subject: name.toLowerCase(), accountId: await ctx.db.insert("accounts", { subject: name.toLowerCase(), name, credits }) });
    type Kid = Awaited<ReturnType<typeof kid>>;
    const make = async ({ subject, accountId }: Kid, name: string) => done(await project.create(as(ctx, subject), { accountId, name, nextNumber: 1 }, { type: "CREATE" }), name).id;
    // A project's event, as its kid. BUILD, RETRY and EDIT create the version they start.
    const send = async ({ subject }: Kid, id: Id<"projects">, event: Parameters<typeof project.send>[2]) => done(await project.send(as(ctx, subject), id, event), event.type).created.versions?.[0] as Id<"versions">;
    // The pipeline's report on a build: a server event, which this internal ctx may send.
    const report = async (id: Id<"versions">, ...events: Parameters<typeof version.send<typeof ctx>>[2][]) => {
      for (const event of events) done(await version.send(ctx, id, event), event.type);
    };
    const [mia, leo, ava, noah] = [await kid("Mia", 70), await kid("Leo", 40), await kid("Ava", 50), await kid("Noah", 23)];

    // Mia: one edited twice (the second edit failed, so it kept the first), one the server imported, one building now.
    const cats = await make(mia, "Space cat game");
    await report(await send(mia, cats, { type: "BUILD" }), { type: "SUCCEEDED" });
    await report(await send(mia, cats, { type: "EDIT", prompt: "Add lasers" }), { type: "SUCCEEDED" });
    await report(await send(mia, cats, { type: "EDIT", prompt: "Make the cat purple" }), { type: "TRY_FALLBACK" }, { type: "FAILED", error: "The model gave up" });
    done(await project.create(ctx, { accountId: mia.accountId, name: "Maths quiz", nextNumber: 1 }, { type: "IMPORT" }), "IMPORT");
    await send(mia, await make(mia, "Dino runner"), { type: "BUILD" });

    // Leo: one whose first build failed on every model, one ready, one built and then deleted.
    await report(await send(leo, await make(leo, "Pizza panic"), { type: "BUILD" }), { type: "TRY_FALLBACK" }, { type: "TRY_FALLBACK" }, { type: "FAILED", error: "Every model timed out" });
    await report(await send(leo, await make(leo, "Robot maze"), { type: "BUILD" }), { type: "SUCCEEDED" });
    const piano = await make(leo, "Silly piano");
    await report(await send(leo, piano, { type: "BUILD" }), { type: "SUCCEEDED" });
    await send(leo, piano, { type: "DELETE" });

    // Ava: an edit building now, one that needed a retry, one never built, one deleted mid-build (its version cancelled, and refunded).
    const unicorn = await make(ava, "Unicorn dress-up");
    await report(await send(ava, unicorn, { type: "BUILD" }), { type: "SUCCEEDED" });
    await send(ava, unicorn, { type: "EDIT", prompt: "Add a rainbow" });
    const volcano = await make(ava, "Volcano escape");
    await report(await send(ava, volcano, { type: "BUILD" }), { type: "FAILED", error: "The game didn't load" });
    await report(await send(ava, volcano, { type: "RETRY" }), { type: "TRY_FALLBACK" }, { type: "SUCCEEDED" });
    await make(ava, "Spelling bee");
    const hotel = await make(ava, "Ghost hotel");
    await send(ava, hotel, { type: "BUILD" });
    await send(ava, hotel, { type: "DELETE" });

    // Noah: one edited twice and promoted back to its first edit, which leaves him 4 credits: not enough to build the other.
    const penguin = await make(noah, "Penguin slide");
    await report(await send(noah, penguin, { type: "BUILD" }), { type: "SUCCEEDED" });
    await report(await send(noah, penguin, { type: "EDIT", prompt: "Add a high score" }), { type: "SUCCEEDED" });
    await report(await send(noah, penguin, { type: "EDIT", prompt: "Make it faster" }), { type: "SUCCEEDED" });
    await send(noah, penguin, { type: "PROMOTE" });
    await make(noah, "Lava floor");
    return null;
  },
});

// Starts the two live builds again, as their kids, so there's a watchdog to
// watch: a first build or a retry of "Dino runner", and an edit of "Unicorn
// dress-up". Each times out 20 seconds on, and refunds itself.
//   npx convex run seed:kick
export const kick = internalMutation({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const started: string[] = [];
    for (const row of await ctx.db.query("projects").take(500)) {
      if (row.name !== "Dino runner" && row.name !== "Unicorn dress-up") continue;
      const owner = await ctx.db.get("accounts", row.accountId);
      const event = { noApp: { type: "BUILD" }, failed: { type: "RETRY" }, ready: { type: "EDIT", prompt: "Add a rainbow" } }[row.state.kind as string] as Parameters<typeof project.send>[2] | undefined;
      if (!owner || !event) continue;
      done(await project.send(as(ctx, owner.subject), row._id, event), event.type);
      started.push(`${row.name}: ${event.type}`);
    }
    return started;
  },
});

// The seed has no identity, and only a project's owner sends its events. So
// it acts as each kid: the same ctx, with that kid's identity, which the
// owner's check then finds their account by. History says the owner did it,
// as it would in the app. For a seed only: a real function's identity is
// whoever called it.
const as = <Ctx extends { auth: Auth }>(ctx: Ctx, subject: string): Ctx => ({ ...ctx, auth: { ...ctx.auth, getUserIdentity: async () => ({ subject, issuer: "seed", tokenIdentifier: `seed|${subject}` }) } });
function done<Result extends { status: string }>(result: Result, what: string) {
  if (result.status !== "done") throw new Error(`The seed's ${what} was refused: ${JSON.stringify(result)}`);
  return result as Extract<Result, { status: "done" }>;
}

// Removes every row, through the machines, so pending timers are cancelled.
// History stays, ending with each row's purge. Local use only.
export const reset = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const row of await ctx.db.query("versions").take(500)) await version.purge(ctx, row._id, { force: true });
    for (const row of await ctx.db.query("projects").take(500)) await project.purge(ctx, row._id, { force: true });
    for (const row of await ctx.db.query("accounts").take(500)) await ctx.db.delete("accounts", row._id);
    for (const row of await ctx.db.query("reports").take(500)) await ctx.db.delete("reports", row._id);
    return null;
  },
});
