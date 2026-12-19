import { z } from "zod";

// The structured output of the profile-copy-draft route (GRD-003, NS-558): a LinkedIn About
// section or a GitHub profile README for Paul to paste himself. Unlike a note, it has no framing:
// every sentence is about Paul, so every sentence cites his stories or atoms with a verbatim
// excerpt, and validate.ts checks each one.
const Cite = z.object({
  // A story or atom id from the evidence the route was given.
  id: z.string().min(1),
  // An excerpt copied exactly from that item's text.
  quote: z.string().min(1),
});

const Sentence = z.object({
  text: z.string().min(1),
  cites: z.array(Cite),
});

export const ProfileCopyDraft = z.object({
  // Bounds wider than either kind's own (PROFILE_COPY_LIMITS), so an off-size draft reaches the
  // check and fails there with a reason, rather than as a bad shape.
  sentences: z.array(Sentence).min(1).max(12),
});

export type ProfileCopyDraft = z.infer<typeof ProfileCopyDraft>;

// What is drafted: the two text fixes a model writes. The headline is the approved thesis, with
// no model (thesisHeadline).
export const PROFILE_COPY_KINDS = ["linkedin_about", "github_readme"] as const;
export type ProfileCopyKind = (typeof PROFILE_COPY_KINDS)[number];
