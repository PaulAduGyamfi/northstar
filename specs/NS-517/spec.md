# NS-517: Read a sponsorship question that lists visa examples

Parent: #794. Requirements: ANS-001, APPLY-012.

## Problem

"Do you now, or will you in the future, require employment visa sponsorship to work in the United
States?" is answered from the two saved answers for that country. The same question ending in
"(For example, F-1, CPT/OPT, J-1, H-1B, TN, etc.)" was not, so the application stopped on an answer
Northstar already had. Any employer on any site can word it this way.

## Change

`countryQuestion` ignores brackets at the end of a label when they hold only "for example", "e.g." or
"such as" and visa names from a closed list, and only when the question asks about now or the future,
so both saved answers are read. The visas are all US ones, so the country must be the United States.
The producer and the Gate share this code, so they agree.

- Only visas an employer asks for (H-1B, H-1B1, E-3, L-1, O-1): the saved answers fill it, Yes or No.
- Any other status in the list (F-1, J-1, TN, CPT, OPT, STEM OPT): a saved Yes fills it. A No goes
  to a person, because the employer may count as sponsorship what they didn't when they saved it.

## Limits

Any other word in the brackets, US visas beside another country, and any question about one time
only or about work authorization, still goes to a person. So does one that names no country ("…require sponsorship for employment visa
status?"): a saved answer is for one country, and the form doesn't say which.

## Tests

Domain: employer-sponsored examples give No, or Yes if either saved answer is Yes; a list with
another status gives only Yes; one saved answer alone never answers; changed, hidden or lookalike
brackets, US visas beside Canada or the United Kingdom, one-time questions and work authorization
stay unanswered.
