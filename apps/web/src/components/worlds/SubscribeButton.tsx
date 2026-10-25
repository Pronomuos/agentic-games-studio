import { Icon } from "../Icon";
import { useCreatorSubscription } from "../../state/creator-subscriptions";
import type { Creator } from "../../types";

export function SubscribeButton({ creator }: { creator: Creator }) {
  const subscription = useCreatorSubscription(creator);
  if (subscription.own || subscription.loading) return null;
  return <button type="button" className={`world-button world-subscribe${subscription.following ? " is-subscribed" : ""}`}
    aria-label={`${subscription.following ? "Subscribed to" : "Subscribe to"} ${creator.displayName}`}
    aria-pressed={subscription.following} aria-busy={subscription.busy}
    title={subscription.following ? `Unsubscribe from ${creator.displayName}` : `Subscribe to ${creator.displayName}`}
    disabled={subscription.busy} onClick={() => void subscription.toggle()}>
    <Icon name={subscription.following ? "check" : "users"} /><span>{subscription.following ? "Subscribed" : "Subscribe"}</span>
  </button>;
}
