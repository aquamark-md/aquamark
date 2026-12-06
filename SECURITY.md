# Security policy

## Supported versions

AquaMark is at 0.1 and unstable. Only the latest release of each package
receives security fixes.

## Reporting a vulnerability

Please report vulnerabilities privately, through the repository's private
security advisory form ("Report a vulnerability" on the Security tab). Do not
open a public issue.

Include what is affected, how to reproduce it, and what an attacker gains. Use
invented content in any example document: never send real documents.

We aim to acknowledge a report within 5 working days and to agree a disclosure
date with you.

## What counts

The format treats every file as untrusted input (spec section 12). Reports we
especially want:

- a way to make a tool read or write outside its tree;
- a recipe that runs, or widens its permissions, without a matching approval;
- a chart, link or other construct that makes a reader fetch from the network;
- document content, comment bodies or names leaking into logs or errors;
- a file that makes a reader crash, hang or use unbounded memory.

An actor name in a file being false is not a vulnerability: names are claims,
and the spec says so (spec 7.3).
