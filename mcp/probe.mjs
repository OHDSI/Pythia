// Only use disposable test accounts. No message means no generation.
import { pathToFileURL } from "node:url";
export async function probe(base, tokens, request = fetch) {
  if (tokens.length !== 2 || tokens.some((t) => !t) || tokens[0] === tokens[1])
    throw Error("Two distinct test identities required");
  const url = new URL(base);
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  )
    throw Error("HTTPS required");
  const call = (id, path, body) =>
    request(base + "/eve/v1/" + path, {
      headers: {
        ...(id == null ? {} : { Authorization: "Bearer " + tokens[id] }),
        "Content-Type": "application/json",
      },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  const status = async (...args) => {
    const r = await call(...args);
    await r.body?.cancel();
    return r.status;
  };
  const report = { anonymous: await status(null, "session", {}), users: [] };
  for (const id of [0, 1]) {
    const info = await call(id, "info");
    const row = { info: info.status };
    report.users.push(row);
    if (!info.ok) continue;
    const { tools } = await info.json();
    row.toolCount = tools?.static?.length ?? Object.keys(tools ?? {}).length;
    const created = await call(id, "session", {});
    row.create = created.status;
    if (!created.ok) continue;
    const { sessionId } = await created.json();
    if (!sessionId) throw Error("No session ID");
    const path = "session/" + encodeURIComponent(sessionId);
    row.read = await status(id, path + "/stream?follow=false");
    row.otherRead = await status(1 - id, path + "/stream?follow=false");
    row.otherReplay = await status(
      1 - id,
      path + "/stream?startIndex=0&follow=false",
    );
    row.otherFollowUp = await status(1 - id, path, { inputResponses: [] });
    row.otherCancel = await status(1 - id, path + "/cancel", {});
    row.ownerCancel = await status(id, path + "/cancel", {});
  }
  const denied = (s) => [403, 404].includes(s);
  report.isolated =
    [401, 403].includes(report.anonymous) &&
    report.users.every(
      (r) =>
        r.info === 200 &&
        r.read === 200 &&
        [r.otherRead, r.otherReplay, r.otherFollowUp, r.otherCancel].every(
          denied,
        ) &&
        [200, 202, 204, 409].includes(r.ownerCancel),
    );
  return report;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const report = await probe(process.argv[2], [
    process.env.PROBE_A,
    process.env.PROBE_B,
  ]);
  console.log(JSON.stringify(report));
  if (!report.isolated) process.exitCode = 1;
}
