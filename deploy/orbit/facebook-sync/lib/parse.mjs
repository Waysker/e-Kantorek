// Turns what Facebook sends to the browser (GraphQL responses and the JSON
// embedded in the page HTML) into posts in the shape of sync_facebook_post
// (migration 041). Facebook changes these structures without notice: every
// field is read defensively, and a post without id, author or date is dropped.

/** JSON documents from a GraphQL response (one JSON object per line). */
export function docsFromGraphql(text) {
  const docs = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      docs.push(JSON.parse(line));
    } catch {
      // Not JSON (e.g. the "for (;;);" guard): skip.
    }
  }
  return docs;
}

/** JSON documents embedded in a page (<script type="application/json">). */
export function docsFromHtml(html) {
  const docs = [];
  for (const match of html.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      docs.push(JSON.parse(match[1]));
    } catch {
      // Broken or non-JSON script: skip.
    }
  }
  return docs;
}

function walk(value, visit) {
  const stack = [value];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    visit(node);
    for (const child of Object.values(node)) {
      if (child && typeof child === "object") stack.push(child);
    }
  }
}

const isoFromEpoch = (seconds) =>
  Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;

const clean = (text) => (typeof text === "string" ? text.replace(/\r\n/g, "\n").trim() : "");

function pollFrom(attachments) {
  for (const attachment of attachments) {
    const target = attachment?.styles?.attachment?.target;
    if (target?.__typename !== "Question") continue;
    const options = (target.options?.nodes ?? [])
      .map((option) => ({
        label: clean(option?.text),
        votes: Number(option?.profile_voters?.count ?? option?.unique_votes_count_company_qa_polls ?? 0) || 0,
      }))
      .filter((option) => option.label);
    if (options.length < 2) continue;
    // In a group the poll's text is the whole post: its first line is the question.
    const firstLine = clean(target.text).split("\n").find((line) => line.trim()) ?? "";
    return {
      question: firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : firstLine || "Ankieta",
      multiple: (target.response_method ?? target.responseMethod) === "CHOOSE_MULTIPLE",
      options: options.slice(0, 100),
    };
  }
  return null;
}

// Links, files and media the post carries, as lines to add under the text.
function attachmentNotes(attachments, body) {
  const notes = [];
  let photos = 0;
  let videos = 0;
  for (const attachment of attachments) {
    const styles = attachment?.styles;
    const type = styles?.__typename ?? "";
    const inner = styles?.attachment;
    if (type.includes("Poll")) continue;
    if (type.includes("Photo") || inner?.media?.__typename === "Photo") {
      photos += Number(inner?.all_subattachments?.count ?? 1) || 1;
      continue;
    }
    if (type.includes("Video") || inner?.media?.__typename === "Video") {
      videos += 1;
      continue;
    }
    const url = inner?.story_attachment_link_renderer?.attachment?.web_link?.url;
    if (typeof url === "string" && /^https?:\/\//.test(url) && !body.includes(url)) {
      const title = clean(inner?.title_with_entities?.text ?? inner?.title);
      notes.push(title && !url.includes(title) ? `${title}: ${url}` : url);
    }
  }
  if (photos) notes.push(photos === 1 ? "(zdjęcie na Facebooku)" : `(zdjęcia na Facebooku: ${photos})`);
  if (videos) notes.push("(film na Facebooku)");
  return notes;
}

function feedbackContext(story) {
  return story?.comet_sections?.feedback?.story?.story_ufi_container?.story?.feedback_context ?? null;
}

function likeCount(story) {
  let best = 0;
  walk(story?.comet_sections?.feedback ?? null, (node) => {
    const count = node?.reaction_count?.count;
    if (Number.isFinite(count) && count > best) best = count;
  });
  return best;
}

function commentTotal(story) {
  const total = feedbackContext(story)?.feedback_target_with_context?.comment_rendering_instance?.comments?.total_count;
  return Number.isFinite(total) ? total : 0;
}

/** Comments found anywhere in the documents, by Facebook id, oldest first. */
export function collectComments(docs) {
  const byId = new Map();
  for (const doc of docs) {
    walk(doc, (node) => {
      // Comments in the group feed come without __typename; on a post page with it.
      if (node.__typename && node.__typename !== "Comment") return;
      if (!node.legacy_fbid || !node.author || node.created_time == null || byId.has(String(node.legacy_fbid))) return;
      const body = clean(node.body?.text ?? node.body_renderer?.text);
      const authorName = clean(node.author?.name);
      const createdAt = isoFromEpoch(node.created_time);
      if (!body || !createdAt) return;
      byId.set(String(node.legacy_fbid), {
        externalId: String(node.legacy_fbid),
        authorName: authorName || "Ktoś z Facebooka",
        authorFbId: fbUserId(node.author?.id),
        body,
        createdAt,
        // The post this comment belongs to, from its base64 id "comment:<post>_<comment>".
        postId: postIdOfComment(node.id),
      });
    });
  }
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function postIdOfComment(id) {
  if (typeof id !== "string") return null;
  try {
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return decoded.match(/^comment:(\d+)_/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Posts of one group found in the documents, newest first. Each has the fields
 * of sync_facebook_post plus commentTotal (how many comments Facebook counts),
 * so the caller knows when to open the post for the rest.
 */
export function collectPosts(docs, groupId) {
  const byId = new Map();
  for (const doc of docs) {
    walk(doc, (node) => {
      if (node.__typename !== "Story" || !node.post_id || !node.comet_sections || byId.has(String(node.post_id))) return;
      const url = typeof node.permalink_url === "string" ? node.permalink_url : "";
      if (groupId && !url.includes(`/groups/${groupId}/`)) return;
      const createdAt = isoFromEpoch(node.creation_time);
      const content = node.comet_sections?.content?.story;
      const authorName = clean(content?.actors?.[0]?.name ?? node.actors?.[0]?.name);
      if (!createdAt || !authorName || !/^\d{1,30}$/.test(String(node.post_id))) return;

      const attachments = [...(node.attachments ?? []), ...(content?.attachments ?? [])];
      const poll = pollFrom(attachments);
      const message = clean(content?.message?.text ?? content?.comet_sections?.message?.story?.message?.text);
      const notes = attachmentNotes(node.attachments ?? [], message);
      const body = [message, ...notes].filter(Boolean).join("\n\n");

      const comments = collectComments([feedbackContext(node)]);

      byId.set(String(node.post_id), {
        externalId: String(node.post_id),
        externalUrl: url.startsWith("https://") ? url : null,
        authorName,
        authorFbId: fbUserId(content?.actors?.[0]?.id ?? node.actors?.[0]?.id),
        createdAt,
        body: body || (poll ? "" : "(wpis bez tekstu, zobacz na Facebooku)"),
        likeCount: likeCount(node),
        poll,
        comments: comments.map(({ postId, ...comment }) => comment),
        commentTotal: commentTotal(node),
      });
    });
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function fbUserId(id) {
  return typeof id === "string" && /^\d{1,30}$/.test(id) ? id : null;
}

/**
 * People who reacted, from the reactions dialog responses:
 * [{ id, name }] without duplicates, and whether Facebook has more to load.
 */
export function collectReactors(docs) {
  const byId = new Map();
  let hasMore = false;
  // Whether more can be loaded comes from the latest page read.
  for (const doc of docs) {
    walk(doc, (node) => {
      const edges = node.reactors?.edges;
      if (!Array.isArray(edges)) return;
      hasMore = Boolean(node.reactors.page_info?.has_next_page);
      for (const edge of edges) {
        const id = fbUserId(edge?.node?.id);
        const name = clean(edge?.node?.name);
        if (id && name && !byId.has(id)) byId.set(id, { id, name });
      }
    });
  }
  return { reactors: [...byId.values()], hasMore };
}

/**
 * Who voted for poll options, from the "voters" dialog and its next pages:
 * { options: [{ label, voters: [{ id, name }] }], hasMore } where hasMore is
 * whether the option read last has more to load. The first page carries the
 * option's text, the next ones only its id.
 */
export function collectPollVoters(docs) {
  const byOption = new Map();
  let hasMore = false;
  for (const doc of docs) {
    walk(doc, (node) => {
      const edges = node.profile_voters?.edges;
      if (!Array.isArray(edges) || typeof node.id !== "string") return;
      const option = byOption.get(node.id) ?? { label: "", voters: new Map() };
      if (typeof node.text === "string" && clean(node.text)) option.label = clean(node.text);
      hasMore = Boolean(node.profile_voters.page_info?.has_next_page);
      for (const edge of edges) {
        const id = fbUserId(edge?.node?.id);
        const name = clean(edge?.node?.name);
        if (id && name && !option.voters.has(id)) option.voters.set(id, { id, name });
      }
      byOption.set(node.id, option);
    });
  }
  return {
    options: [...byOption.values()]
      .filter((option) => option.label)
      .map((option) => ({ label: option.label, voters: [...option.voters.values()] })),
    hasMore,
  };
}

// Facebook's grey placeholder for people without a photo.
const DEFAULT_PHOTO = /\/t1\.30497-1\//;

/** The largest profile photo on a profile page, or null (none or placeholder). */
export function profilePhotoUrl(docs) {
  let best = null;
  for (const doc of docs) {
    walk(doc, (node) => {
      const uri = node.profilePicLarge?.uri;
      if (!best && typeof uri === "string" && uri.startsWith("https://")) best = uri;
    });
  }
  return best && !DEFAULT_PHOTO.test(best) ? best : null;
}

/** Everyone seen in posts, comments and reactions: [{ id, name }] for avatar lookup. */
export function collectPeople(posts, reactorLists = []) {
  const byId = new Map();
  const add = (id, name) => {
    if (id && name && !byId.has(id)) byId.set(id, { id, name });
  };
  for (const post of posts) {
    add(post.authorFbId, post.authorName);
    for (const comment of post.comments) add(comment.authorFbId, comment.authorName);
  }
  for (const list of reactorLists) for (const reactor of list) add(reactor.id, reactor.name);
  return [...byId.values()];
}
