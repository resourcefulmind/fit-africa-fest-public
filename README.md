# Fit Africa Fest: public copy of the code

This is a public copy of the code behind [fitafricafest.com](https://fitafricafest.com): the site, the ticketing and the Door Check-in app for Fit Africa Fest, a fitness festival in Lagos on Saturday 5th December 2026.

The working repo is private, and this copy was made from it on 21 December 2026 as a single commit.

## How it differs from the working repo

- The history is not here: the working repo's 315 commits, 76 pull requests and 31 issues stay private because they hold real people's names and phone numbers.
- The organising committee's names in the tests, specs and examples are made up (Ada, Bimpe, Chidi, Dayo, Efe, Femi and Gbenga), and so are their phone numbers.
- The Paystack decision record names the account holder by their role, the finance lead.
- A few test names modelled on what people typed into the sign-up form are made up too.
- The links to the photo and video folders are placeholders.
- The outreach calendar is left out, and one spec no longer gives the number of Tickets sold.

Everything else is the code as it ran on the day.

## What is here

- `src/`: the Astro site and the Cloudflare Worker behind it, including the Door Check-in app.
- `migrations/`: the 24 migrations that build the D1 database.
- `test/`: 660 Worker tests (Vitest) and 25 end-to-end test files (Playwright).
- `docs/specs/`: the 7 specs, each with a table of the decisions it rests on and who made each one.
- `docs/adr/`: the 9 decision records.
- `GLOSSARY.md`: the words the code and the docs use.

## Running the tests

```sh
npm ci
npm test
```

The Worker tests need no keys. Running the site locally and deploying it are covered in `docs/deploy.md`.

## The write-up

How it was built, and why, is in the essay [How I built a Lagos festival's ticketing for $12](https://www.opeyemibangkok.com/blog/lagos-festival-ticketing-for-12).

The festival is over, and this copy is not maintained.

## Licence

The code is under the MIT licence, in `LICENSE`. The festival's name, film and photos are not part of that licence.
