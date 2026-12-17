"use strict";
// Attach a file to a Bullhorn record. Every upload goes through here.
// Bullhorn takes the file as base64 JSON, and fileType must always be the word SAMPLE; what kind of file it is goes in
// "type". https://bullhorn.github.io/rest-api-docs/#put-file  If that's refused, the raw form is tried once.

/** session: {restUrl, bhRestToken}. o: {name, type, description, contentType}. Returns the new file's id. */
async function attach(session, entity, id, buf, o, doFetch) {
  doFetch = doFetch || fetch; o = o || {};
  const name = String(o.name || "File").slice(0, 150), type = o.type || "Other", ref = "anura-" + Date.now();
  const at = function (path, params) { return session.restUrl + "file/" + entity + "/" + encodeURIComponent(id) + path + "?" + new URLSearchParams(Object.assign({}, params, { BhRestToken: session.bhRestToken })); };
  const body = { externalID: ref, fileType: "SAMPLE", name: name, type: type, fileContent: buf.toString("base64") };
  if (o.contentType) body.contentType = o.contentType;
  if (o.description) body.description = String(o.description).slice(0, 500);
  let r = await doFetch(at("", {}), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  let said = r.ok ? "" : (await r.text()).slice(0, 200);
  if (!r.ok && r.status >= 400 && r.status < 500 && r.status !== 401) { // refused, so nothing was saved
    const form = new FormData(); form.append("file", new Blob([buf]), name);
    r = await doFetch(at("/raw", { externalID: ref, fileType: "SAMPLE", name: name, type: type }), { method: "PUT", body: form, signal: AbortSignal.timeout(60000) });
    if (!r.ok) said += " / " + (await r.text()).slice(0, 200);
  }
  if (!r.ok) throw new Error("Bullhorn file error (" + r.status + "): " + said);
  const j = await r.json().catch(function () { return {}; });
  return { fileId: j.fileId || j.id || null };
}
module.exports = { attach: attach };
