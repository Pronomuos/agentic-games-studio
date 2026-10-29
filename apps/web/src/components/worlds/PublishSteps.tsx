import { Icon } from "../Icon";

export function PublishSteps({ step, onStepChange, firstEditableStep = 1, disabled = false, labels = ["Upload", "Details", "Visibility"] }: {
  step: number;
  onStepChange: (step: number) => void;
  firstEditableStep?: number;
  disabled?: boolean;
  labels?: string[];
}) {
  return <ol className="world-publish-steps" aria-label="Publishing steps" style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))` }}>
    {labels.map((label, index) => {
      const number = index + 1;
      return <li key={label} aria-current={step === number ? "step" : undefined} className={step > number ? "is-complete" : ""}>
        <span>{step > number ? <Icon name="check" /> : number}</span><strong>{label}</strong>
        {number >= firstEditableStep && number < step && <button type="button" className="world-publish-step-target" aria-label={`Go to ${label}`} disabled={disabled} onClick={() => onStepChange(number)} />}
      </li>;
    })}
  </ol>;
}
