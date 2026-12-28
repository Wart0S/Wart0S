name: Redraw the city

on:
  schedule:
    - cron: "17 21 * * *" # every night, 00:17 in Türkiye
  workflow_dispatch:
  push:
    branches: [main]
    paths:
      - "scripts/**"
      - ".github/workflows/main.yml"

permissions:
  contents: write

concurrency:
  group: city
  cancel-in-progress: false

jobs:
  draw:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v7

      # Files uploaded through the website can land in the root. Move them into their folders.
      - name: Tidy up
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          mkdir -p assets scripts
          for f in city.mjs city.template.svg city-mobile.template.svg; do
            if [ -f "$f" ]; then git mv -f "$f" "scripts/$f"; fi
          done
          for f in city keelson litra sovira; do
            for v in "$f.svg" "$f-mobile.svg"; do
              if [ -f "$v" ]; then git mv -f "$v" "assets/$v"; fi
            done
          done
          if [ -f main.yml ]; then git rm -q main.yml; fi
          if ! git diff --cached --quiet; then
            git commit -m "Move files into folders"
            git push origin HEAD:main
          fi

      - name: Draw
        run: node scripts/city.mjs
        env:
          GITHUB_TOKEN: ${{ github.token }}
          PROFILE_LOGIN: ${{ github.repository_owner }}

      - name: Save
        run: |
          git add assets
          if git diff --cached --quiet; then
            echo "No change tonight."
            exit 0
          fi
          git commit -m "Redraw the city"
          git pull --rebase origin main
          git push origin HEAD:main
