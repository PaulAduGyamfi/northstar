import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ConnectionLink } from "../app/jobs/job-connections";
import { PeopleRows } from "../app/network-people";
import type { Person } from "./network";

const person = (firstName: string, lastName: string): Person => ({
  id: firstName + lastName,
  firstName,
  lastName,
  company: "Initech",
  title: "Engineer",
  kind: "linkedin",
  connectedOn: null,
});

function render(people: Person[], total = people.length) {
  return renderToStaticMarkup(
    <ConnectionLink jobId="example" view={{ people, total, workedThere: false }} />,
  );
}

it("leaves no empty link when there are no matches", () => {
  expect(render([])).toBe("");
});

it("links a single connection to the referral section without exposing contact details", () => {
  const html = render([person("Ada", "Quill")]);
  expect(html).toContain('href="/jobs/example#warm-referral"');
  expect(html).toContain("You know Ada Quill");
  expect(html).toContain(">AQ<");
  expect(html).not.toContain("Engineer");
});

it("uses a surname when a first name is missing", () => {
  expect(render([person("Ada", "Quill"), person("", "Lin")])).toContain("You know Ada and Lin");
});

it("counts people beyond the returned sample and limits the avatar stack", () => {
  const html = render(
    ["Ada", "Sam", "Jo", "Mia", "Alex"].map((name) => person(name, "Quill")),
    13,
  );
  expect(html).toContain("You know Ada, Sam and 11 others");
  expect(html).not.toContain(">MQ<");
});

it("distinguishes people with the same first name", () => {
  expect(render([person("Ada", "Quill"), person("Ada", "Lee"), person("Jo", "Doe")])).toContain(
    "You know Ada Quill, Ada Lee and 1 other",
  );
});

it("shows local initials on the linked list of people", () => {
  const html = renderToStaticMarkup(
    <PeopleRows people={[person("Ada", "Quill")]} label="People" />,
  );
  expect(html).toContain(">AQ<");
});
