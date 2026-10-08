import { Link } from "react-router-dom";
import { PUBLISH_PITCH } from "../lib/brand";

const actions = [
  {
    title: "Play",
    copy: "Discover games and play instantly in your browser.",
    href: "/play",
  },
  {
    title: "Publish",
    copy: PUBLISH_PITCH,
    href: "/studio/publish",
  },
  {
    title: "Share",
    copy: "Share your games with friends — or with the world.",
    href: "/play?tab=new",
  },
] as const;

export function HomePage() {
  return (
    <div className="home-page">
      <section className="home-intro">
        <h1>Play, publish and share games worldwide.</h1>
      </section>

      <section className="home-actions" aria-label="What you can do on Flumen">
        {actions.map((action) => (
          <article key={action.title}>
            <h2><Link to={action.href}>{action.title}</Link></h2>
            <p>{action.copy}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
