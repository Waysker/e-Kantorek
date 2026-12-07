// Parser tests on made-up data in the shape Facebook sends (December 2026).
// Real captures hold members' posts and stay out of the repository.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { collectComments, collectPeople, collectPollVoters, collectPosts, collectReactors, docsFromGraphql, docsFromHtml, profilePhotoUrl } from "./parse.mjs";

const GROUP = "1006246299421843";
const url = (id) => `https://www.facebook.com/groups/${GROUP}/posts/${id}/`;
const commentId = (post, comment) => Buffer.from(`comment:${post}_${comment}`).toString("base64");

function story({ id, time, author, text, attachments = [], reactions = 0, total = 0, comments = [] }) {
  return {
    __typename: "Story",
    post_id: id,
    creation_time: time,
    permalink_url: url(id),
    actors: [{ id: `8${id}`, name: author }],
    attachments,
    comet_sections: {
      content: { story: { actors: [{ name: author }], message: text == null ? null : { text } } },
      feedback: {
        story: {
          story_ufi_container: {
            story: {
              feedback_context: {
                feedback_target_with_context: {
                  comment_rendering_instance: { comments: { total_count: total } },
                  comet_ufi_summary_and_actions_renderer: {
                    feedback: { adaptive_ufi_action_renderers: [{ feedback: { reaction_count: { count: reactions } } }] },
                  },
                },
                interesting_top_level_comments: comments.map((c) => ({ comment: c })),
              },
            },
          },
        },
      },
    },
  };
}

const comment = (post, id, time, author, text, typename) => ({
  ...(typename ? { __typename: typename } : {}),
  id: commentId(post, id),
  legacy_fbid: id,
  created_time: time,
  author: { id: `9${id}`, name: author },
  body: { text },
  depth: 0,
});

const poll = {
  styles: {
    __typename: "StoryAttachmentTextPollStyleRenderer",
    attachment: {
      target: {
        __typename: "Question",
        text: "Ankieta odnośnie próby 5 stycznia\nZaznaczcie do piątku",
        response_method: "CHOOSE_MULTIPLE",
        options: { nodes: [{ text: "Będę", profile_voters: { count: 19 } }, { text: "Nie będę", profile_voters: { count: 3 } }] },
      },
    },
  },
};

const link = {
  styles: {
    __typename: "StoryAttachmentShareStyleRenderer",
    attachment: {
      title_with_entities: { text: "Pokoje warsztaty 2026.xlsx" },
      story_attachment_link_renderer: { attachment: { web_link: { url: "https://docs.google.com/spreadsheets/d/x" } } },
    },
  },
};

const photo = { styles: { __typename: "StoryAttachmentPhotoStyleRenderer", attachment: { media: { __typename: "Photo" } } } };

describe("facebook parser", () => {
  const feedLine = (node) => JSON.stringify({ label: "x$stream$y", path: ["node", "group_feed", "edges", 1], data: { node } });

  it("reads posts from GraphQL lines, newest first, with likes, poll, links and feed comments", () => {
    const text = [
      'for (;;);',
      feedLine(story({ id: "100", time: 1796038782, author: "Daria Makarska", text: "Ankieta odnośnie próby 5 stycznia\nZaznaczcie do piątku", attachments: [poll], reactions: 2 })),
      feedLine(
        story({
          id: "200",
          time: 1796169489,
          author: "Szymon Mikoda",
          text: "Pokoje na warsztaty",
          attachments: [link, photo],
          reactions: 13,
          total: 2,
          comments: [comment("200", "201", 1796197026, "Karolina Krupa", "polecam!!")],
        }),
      ),
    ].join("\n");
    const posts = collectPosts(docsFromGraphql(text), GROUP);
    assert.deepEqual(posts.map((p) => p.externalId), ["200", "100"]);
    const [szymon, daria] = posts;
    assert.equal(szymon.createdAt, "2026-12-01T23:58:09.000Z");
    assert.equal(szymon.externalUrl, url("200"));
    assert.equal(szymon.likeCount, 13);
    assert.equal(
      szymon.body,
      "Pokoje na warsztaty\n\nPokoje warsztaty 2026.xlsx: https://docs.google.com/spreadsheets/d/x\n\n(zdjęcie na Facebooku)",
    );
    assert.equal(szymon.commentTotal, 2);
    assert.deepEqual(szymon.comments, [
      { externalId: "201", authorName: "Karolina Krupa", authorFbId: "9201", body: "polecam!!", createdAt: "2026-12-02T07:37:06.000Z" },
    ]);
    assert.deepEqual(daria.poll, {
      question: "Ankieta odnośnie próby 5 stycznia",
      multiple: true,
      options: [{ label: "Będę", votes: 19 }, { label: "Nie będę", votes: 3 }],
    });
  });

  it("reads posts embedded in the page HTML and skips other groups and broken stories", () => {
    const other = story({ id: "300", time: 1796000000, author: "Ktoś", text: "x" });
    other.permalink_url = "https://www.facebook.com/groups/999/posts/300/";
    const html = [
      `<script type="application/json" data-sjs>${JSON.stringify({ require: [[{ data: { node: story({ id: "400", time: 1796000000, author: "Ania Raczkowska", text: null, attachments: [photo] }) } }]] })}</script>`,
      `<script type="application/json">${JSON.stringify({ node: other })}</script>`,
      `<script type="application/json">${JSON.stringify({ node: story({ id: "500", time: 1796000000, author: "", text: "bez autora" }) })}</script>`,
      `<script type="application/json">{broken</script>`,
    ].join("");
    const posts = collectPosts(docsFromHtml(html), GROUP);
    assert.deepEqual(posts.map((p) => [p.externalId, p.body]), [["400", "(zdjęcie na Facebooku)"]]);
  });

  it("collects all comments and replies of a post page, oldest first, with their post id", () => {
    const page = {
      comments: {
        edges: [
          { node: { ...comment("700", "702", 1793198501, "Ania Raczkowska", "Drugi", "Comment"), feedback: { replies_connection: { edges: [{ node: { ...comment("700", "703", 1793201466, "Tomasz Smołka", "Odpowiedź", "Comment"), depth: 1 } }] } } } },
          { node: comment("700", "701", 1793198492, "Ania Raczkowska", "Pierwszy", "Comment") },
          { node: comment("700", "704", 1793198600, "X", "   ", "Comment") },
        ],
      },
      notAComment: { __typename: "Story", legacy_fbid: "1", created_time: 1, author: { name: "x" }, body: { text: "x" } },
    };
    const comments = collectComments([page]);
    assert.deepEqual(comments.map((c) => [c.externalId, c.body, c.postId]), [
      ["701", "Pierwszy", "700"],
      ["702", "Drugi", "700"],
      ["703", "Odpowiedź", "700"],
    ]);
  });
});

describe("reactions, photos and people", () => {
  const page = (names, next) => ({
    data: { node: { reactors: { edges: names.map(([id, name]) => ({ node: { id, name } })), page_info: { has_next_page: next } } } },
  });

  it("collects reactors without duplicates and reads 'more' from the latest page", () => {
    const first = collectReactors([page([["1", "Kasia Rech"], ["2", "Hania Liro"]], true)]);
    assert.deepEqual(first, { reactors: [{ id: "1", name: "Kasia Rech" }, { id: "2", name: "Hania Liro" }], hasMore: true });
    const all = collectReactors([page([["1", "Kasia Rech"], ["2", "Hania Liro"]], true), page([["2", "Hania Liro"], ["3", "Ola"], ["x", "bez id"]], false)]);
    assert.deepEqual(all.reactors.map((r) => r.id), ["1", "2", "3"]);
    assert.equal(all.hasMore, false);
  });

  it("takes the large profile photo and ignores Facebook's placeholder", () => {
    const photo = (uri) => [{ data: { user: { profile_header_renderer: { user: { profilePicLarge: { uri } } } } } }];
    assert.equal(profilePhotoUrl(photo("https://scontent.xx.fbcdn.net/v/t39.30808-1/1.jpg?ctp=s200x200")), "https://scontent.xx.fbcdn.net/v/t39.30808-1/1.jpg?ctp=s200x200");
    assert.equal(profilePhotoUrl(photo("https://scontent.xx.fbcdn.net/v/t1.30497-1/default.jpg")), null);
    assert.equal(profilePhotoUrl([{}]), null);
  });

  it("lists everyone seen, once", () => {
    const posts = [
      { authorFbId: "1", authorName: "Daria", comments: [{ authorFbId: "2", authorName: "Ola" }, { authorFbId: null, authorName: "X" }] },
      { authorFbId: "1", authorName: "Daria", comments: [] },
    ];
    assert.deepEqual(collectPeople(posts, [[{ id: "2", name: "Ola" }, { id: "3", name: "Kasia" }]]).map((p) => p.id), ["1", "2", "3"]);
  });
});

describe("poll voters", () => {
  const edge = (id, name) => ({ node: { __typename: "User", id, name }, cursor: "c" });

  it("joins an option's pages by its id and says whether more is left", () => {
    const first = { data: { question_option: { id: "301", text: " Będę ", voters: { count: 3 }, profile_voters: { edges: [edge("11", "Ania Raczkowska"), edge("12", "Kasia Rech")], page_info: { has_next_page: true } } } } };
    const next = { data: { node: { __typename: "QuestionOption", id: "301", profile_voters: { edges: [edge("12", "Kasia Rech"), edge("13", "Tomasz Smołka")], page_info: { has_next_page: false } } } } };
    const other = { data: { question_option: { id: "302", text: "Nie będzie mnie", profile_voters: { edges: [edge("14", "Ola Kowalska")], page_info: { has_next_page: false } } } } };
    assert.equal(collectPollVoters([first]).hasMore, true);
    const { options, hasMore } = collectPollVoters([first, next, other]);
    assert.equal(hasMore, false);
    assert.deepEqual(options, [
      { label: "Będę", voters: [{ id: "11", name: "Ania Raczkowska" }, { id: "12", name: "Kasia Rech" }, { id: "13", name: "Tomasz Smołka" }] },
      { label: "Nie będzie mnie", voters: [{ id: "14", name: "Ola Kowalska" }] },
    ]);
  });
});
