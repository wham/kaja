import { kaja } from "kaja";
import { Repos, Users } from "github";

const username = (kaja.input.user || (await kaja.askStr("Which GitHub user?"))).trim();

const [person, repos] = await Promise.all([Users.GetByUsername({ username }), Repos.ListForUser({ username, sort: "pushed", direction: "desc", perPage: 30 })]);

kaja.table([person], (who) => ({
  name: who.name || who.login,
  location: who.location ?? "",
  followers: who.followers,
  repos: who.publicRepos,
  since: who.createdAt,
}));

kaja.table(
  repos.items.filter((repository) => !repository.fork),
  (repository) => ({
    repo: kaja.run("repo-pulse", { repo: repository.fullName }, { label: repository.name }),
    stars: repository.stargazersCount ?? 0,
    language: repository.language ?? "",
    pushed: repository.pushedAt ?? "",
  }),
  { title: "Their own repositories, by last push" },
);
