# Family Vote

One vote per person, everyone rates every option 1–5 stars, and the results update live.

## Change the options
Edit `options.json` (title, subtitle, and the list of options), then push to GitHub. Render redeploys automatically.

## Deploy to Render (about 10 minutes)
1. Create a new **GitHub repository** and upload all these files (keep the folder structure: `public/index.html` inside a `public` folder).
2. In Render, click **New → Blueprint**, connect your GitHub account, and pick the repository.
3. Render reads `render.yaml` and creates:
   - a free web service (`family-vote`)
   - a free Postgres database (`family-vote-db`), so votes survive restarts
4. Click **Apply**. When it finishes, open the URL Render gives you (e.g. `https://family-vote.onrender.com`) and share it in your family group.

**Free plan notes**
- The site "sleeps" after 15 minutes without visitors; the first visit after that takes about 30–60 seconds to load.
- Render's free Postgres database expires after about 30 days. That's fine for a family vote, but export the results before then. To keep it longer, upgrade the database plan.

## How voting works
- Each person enters their name and rates every option.
- **Changing a vote:** open the link again on the same phone. Their name and stars are pre-filled; change them and tap **Update my vote**.
- If someone tries to vote under a name that was already used on a different phone, it's blocked.

## Organizer tools
Your admin key is in Render → `family-vote` service → **Environment** → `ADMIN_KEY`.

- See everyone's individual ratings:
  `https://YOUR-APP.onrender.com/api/admin/votes?key=YOUR_ADMIN_KEY`
- Reset one person's vote (e.g. they switched phones), then they can vote again:
  ```
  curl -X DELETE "https://YOUR-APP.onrender.com/api/admin/votes/Priya?key=YOUR_ADMIN_KEY"
  ```

## Run on your own computer
```
npm install
npm start
```
Then open http://localhost:3000. Without `DATABASE_URL`, votes are saved to `data/votes.json`.
