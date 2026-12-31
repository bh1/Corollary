# Security

**Report a vulnerability privately**, not in a public issue: open the repository's **Security** tab on GitHub and choose **Report a vulnerability**. If that button is missing, open an issue that says only that you have a security report, with no details.

Please include the version (shown at the bottom of the Settings menu), the platform, and the steps to reproduce. Never attach your real plan; the sample plan is enough.

Fixes go into the latest release. Older versions are not patched.

What the app is meant to guarantee:

- Your plan stays on your computer, as plain JSON. It is not encrypted; anyone who can read your user account can read it.
- The app goes online only when you click **Check for updates** or open a link.
- An imported file can change your plan's numbers, and nothing else on the computer.

The installers are not signed by a registered developer. Compare the SHA-256 digest on the release page before opening one.
