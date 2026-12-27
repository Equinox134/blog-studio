# Equinox Blog Studio

A local, single-user editor for `Equinox134/equinox134.github.io` (Jekyll/Chirpy, `master`). It does not modify your theme or workflow. Your existing `pages-deploy.yml` builds and deploys after a push to `master`.

## Start on Windows

1. Extract the entire ZIP into its own folder, e.g. `C:\Tools\BlogStudio` (outside the blog repository).
2. Install **Python 3.10–3.12** from python.org if needed (enable Add Python to PATH), and **Git for Windows**. If Git has not been set up, authenticate with Git Credential Manager or SSH; configure your Git name/email. Your ChatGPT GitHub connection does not automatically authenticate a program running on your PC.
3. Double-click `Start_Blog_Studio.bat`. The first run creates a virtual environment and installs the Python dependencies. It opens a local browser tab. Keep the terminal window running. No API key or hosted server is needed.
4. Choose **Repository**. Enter the root of the existing clone (it must contain `_posts` and `_config.yml`) and click **Connect existing folder**. Alternatively use **Clone from GitHub** with a folder that does not exist yet. A default folder is suggested in your home directory.
5. Choose **New article**, import a Markdown file, or open a published article. Write in Markdown as usual, using `$...$` for inline math and `$$...$$` for display math. Add images via file selection, drop, or paste. Front matter is generated with your existing author, date, categories, tags, excerpt, math and mermaid conventions. Existing tags retain their case.
6. **Review & publish** displays exact paths and Markdown. Confirm **Publish to GitHub** to create a commit and push it. Follow the **Deployments** link to monitor GitHub Actions. A successful push does not guarantee that the Pages build succeeded yet.

Linux/WSL: run `./start.sh`; if the browser does not open, copy the loopback URL printed in the terminal. The server starts on a random available port. Keep the terminal running. On Windows, if the repository is stored inside WSL, using the WSL launcher and Linux Git is generally simpler.

## Features

- Search and open the published posts of your local clone; edit without changing the original filename and retain additional YAML fields.
- Drafts and Published are collapsible sidebar sections. Discard a local draft from its sidebar row or from the editor footer. Published files are kept. Drafts autosave to `%LOCALAPPDATA%\EquinoxBlogStudio` (or `~/EquinoxBlogStudio` on Linux). Ctrl+S saves immediately.
- **Raw Markdown** edits the source. **Live Edit** shows inline images, rendered equations, and syntax-highlighted fenced code alongside editable Markdown. Click an equation to edit its LaTeX or click **Edit code** to reveal its Markdown fence in place. Hover over an image and drag the lower-right handle, or focus the handle and use the arrow keys. Resizing stores an HTML image width so the size carries over to Jekyll. Both editors support Tab to indent and Shift+Tab to outdent. Press Escape and then Tab to move focus out of the editor.
- **Live Edit** renders headings, lists, tables, blockquotes, horizontal rules, links, inline code, emphasis and strikethrough. Click a rendered Markdown block to edit it in place. Moving to another block restores the formatting. Click a figure caption to edit its text, or use **Edit figure HTML** to edit the figure’s markup.
- The writing toolbar can quote selected lines, insert links, and align text or images. Click an image in **Live Edit** or place the caret on its source in **Raw Markdown**, then choose **Caption**. Live Edit also shows caption and alignment controls when you hover over an image.
- **Side Preview** keeps the rendered article beside either editor. It updates as you type in **Auto** mode. In **Manual**, choose **Update preview** to render the current draft. **Full Preview** uses the whole workspace and updates automatically. Both render Markdown, highlight fenced code blocks with recognized language names, and show HTML figures, captions, and images. Sandboxed MathJax and Mermaid scripts load from jsDelivr. Markdown and code highlighting work offline once the Python dependencies are installed.
- Images are kept in the draft folder until publish. Referenced new images go into `assets/img/blog-studio/<post-title-slug>/`. Existing published asset paths are preserved. Exporting Markdown produces the publication links, so image attachments must be copied separately.
- The publisher checks for a clean working tree, correct remote, master branch, current upstream commit, duplicate filename and stale edited post. Only the post and its referenced images are staged. It never force pushes. If GitHub rejects the push, the local commit and draft are retained; fix authentication/network and use **Push pending commits**. That action pushes all current local master commits after checking they are a fast-forward from origin/master; only use it when those commits are intended for publication.
- **Sync** fetches and fast-forwards a clean local master. If both sides have divergent changes, resolve them manually in Git before publishing. No automatic reset or stash is performed.
- Existing post deletion is explicitly confirmed; images are retained to avoid breaking other articles. Git history remains available.

## Exact theme preview (optional)

The integrated preview supports standard Markdown and a restricted set of HTML figure tags and attributes. Liquid templates, Kramdown-specific extensions, and some styling may look different in Chirpy. To see the actual site, save or publish the content into your local repository and run your existing Jekyll toolchain from that repository:

```sh
bundle install
bundle exec jekyll serve
```

Open `http://localhost:4000`. This requires Ruby/Bundler and your repository dependencies; the CI currently uses Ruby 3.3. The integrated editor does not install or run Ruby. You can review the generated post on the publish screen before pushing; use Markdown export if you want to manually test an unpublished post with Jekyll.

## Troubleshooting

- **Git authentication**: run `git fetch origin`/`git push` in your own terminal using your normal Git credentials. Blog Studio does not prompt for passwords or store tokens.
- **Author identity missing**: set `git config --global user.name "Your Name"` and `git config --global user.email "your GitHub email"` (or configure locally in the repo).
- **Uncommitted changes**: handle them manually; the publisher will not include unrelated files in a commit.
- **Post changed**: sync, reopen the published file, and manually reconcile your draft. Existing files are never silently overwritten.
- **Math/diagram not rendering**: check internet access to jsDelivr and the MathJax/Mermaid checkboxes; your original Markdown is unchanged.
- **Close application**: close the terminal (or Ctrl+C); drafts remain on disk.

## Tests

`python test_studio.py` creates temporary bare Git repositories and clones, never contacts the real blog, and exercises publication, image staging, metadata preservation, collision protection, stale review, dirty working tree, deletion and push rejection. The server uses a random loopback port and a per-session request token. Do not expose the local server to the network.

The source is included; this is a Python launcher package, not a compiled Windows executable.
