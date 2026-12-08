# Finance Tool

A reviewed record of Will's money by tax year: a Google Sheet that holds the record, a kit of scripts that do the mechanical work, and Claude Code sessions that operate the kit. See `CLAUDE.md` for the runbook and the current position.

    npm install
    npm test
    npm run kit -- config --sheet <url> --key <path to service account key>
    npm run kit -- init-sheet

The service account key and Gmail app passwords are never committed.
