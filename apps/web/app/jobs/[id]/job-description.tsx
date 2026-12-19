import { ArrowUp, BookOpen, ChevronDown, List } from "lucide-react";
import {
  type DescriptionBlock,
  parseJobDescription,
  type TextSegment,
} from "../../../src/job-description";
import { DESCRIPTION_HEADING, NO_DESCRIPTION } from "../../../src/job-page";

function inline(segments: TextSegment[]) {
  return segments.map((segment, i) =>
    segment.strong ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the posting is static text.
      <strong key={i}>{segment.text}</strong>
    ) : (
      segment.text
    ),
  );
}

function PostingBlock({ block, id }: { block: DescriptionBlock; id: string }) {
  if (block.kind === "heading") {
    return (
      <h3 id={id} tabIndex={-1}>
        {block.text}
      </h3>
    );
  }
  if (block.kind === "paragraph") return <p>{inline(block.segments)}</p>;
  const items = block.items.map((item, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, including repeated items.
    <li key={i}>{inline(item)}</li>
  ));
  return block.kind === "numbered" ? <ol start={block.start}>{items}</ol> : <ul>{items}</ul>;
}

export function JobDescription({ lines }: { lines: readonly string[] }) {
  // Stable local targets even for repeated headings. Posting text never becomes a URL or HTML.
  const blocks = parseJobDescription(lines).map((block, index) => ({
    block,
    id: `job-section-${index}`,
  }));
  const links = blocks.flatMap(({ block, id }, i) =>
    block.kind === "heading" && i + 1 < blocks.length && blocks[i + 1]?.block.kind !== "heading"
      ? [
          <a key={id} href={`#${id}`}>
            {block.text}
          </a>,
        ]
      : [],
  );
  const outline = links.length >= 3;
  return (
    <section className="detail-section job-reader" aria-labelledby="about-the-job">
      <h2 id="about-the-job" tabIndex={-1}>
        <BookOpen size={20} aria-hidden="true" />
        {DESCRIPTION_HEADING}
      </h2>
      {outline && (
        <nav aria-label="Job description sections">
          <details>
            <summary>
              <List size={17} aria-hidden="true" />
              Jump to a section
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            {links}
          </details>
          <div className="job-outline">
            <strong>In this posting</strong>
            {links}
          </div>
        </nav>
      )}
      <div className="job-description">
        {blocks.length === 0 && <p className="muted">{NO_DESCRIPTION}</p>}
        {blocks.map(({ block, id }) => (
          <PostingBlock key={id} id={id} block={block} />
        ))}
        {outline && (
          <a href="#about-the-job" className="job-reader-back">
            <ArrowUp size={15} aria-hidden="true" />
            Back to the description
          </a>
        )}
      </div>
    </section>
  );
}
