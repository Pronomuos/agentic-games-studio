export function FeedPanelHeader({
  title,
  count,
  subtitle,
  titleId,
  onClose,
}: {
  title: string;
  count?: string;
  subtitle?: string;
  titleId?: string;
  onClose: () => void;
}) {
  return (
    <header className="feed-panel-header">
      <div className="feed-panel-header-copy">
        <div className="feed-panel-heading-line">
          <h2 id={titleId}>{title}</h2>
          {count ? <span className="feed-panel-count">{count}</span> : null}
        </div>
        {subtitle ? <span className="feed-panel-subtitle">{subtitle}</span> : null}
      </div>
      <button type="button" className="feed-panel-close" onClick={onClose} aria-label="Close">
        ×
      </button>
    </header>
  );
}
