# Coursework and completed sections

Both coursework-skills and course-section-skills use six synthetic topics covering finance, patient care, teaching, design, an introduction and an injected instruction. These development examples are small and shared across the two routes. They measure exact skill extraction on those examples, not general quality.

The first draft let course names leak into the results. The second removed that context but missed standalone skills. The accepted prompts label each completed lesson and cover non-software techniques. Each model passed 6/6 on each route. The comparison in course-skills.test.ts replays both the opus and fixtures directories with the same grader. Total estimated API cost for three rounds was $0.0723 including both models (ADR-0076 pricing, rounded up). Replaying them is offline.

Use deterministic extraction first. Only a short topic entered for suggestions is eligible for model use. Raw documents, downloaded exports and course histories stay out of the model request. Suggestions require review.
