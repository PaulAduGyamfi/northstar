import { expect, it } from "vitest";
import { academicItem, academicLines } from "./coursework.js";

it("retains only editable course candidates without grades, identity or failed classes", () => {
  const text =
    "Student ID 99112233\nGPA 3.5\nNURS 401 Patient assessment 3.0 A-\nBIO 201 Biology F 3.0\nART 201 Art SID: AB12345\nACC101 Accounting F\nHIST 501 In progress\nCourse: Excel\nThesis: Patient safety\nProject: Student ID 9988123";
  expect(academicLines(text)).toEqual([
    { title: "Patient assessment", code: "NURS 401" },
    { title: "Excel" },
    { title: "Patient safety", project: "Patient safety" },
  ]);
  expect(academicLines("Course: SQL\n".repeat(30000))).toEqual([]);
});
it("distinguishes applied capstones from classes and suggests skills only from work", () => {
  const c = {
    title: "Accounting",
    program: "Excel",
    institution: "Example Academy",
    term: "Fall 2025",
  };
  expect(academicItem(c, "abc")).toMatchObject({ sourceKind: "college", skills: ["Accounting"] });
  expect(academicItem({ ...c, project: "Forecasting" }, "abc")).toMatchObject({
    sourceKind: "capstone",
    skills: ["Forecasting", "Accounting"],
  });
  expect(() => academicItem({ ...c, title: "GPA 4.0" }, "abc")).toThrow();
});
