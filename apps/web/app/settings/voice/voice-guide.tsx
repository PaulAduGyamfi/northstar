import { guideLines, type VoiceMeasures } from "../../../src/voice-settings";

// The measured guide in plain sentences: numbers only, never Paul's writing.
export function VoiceGuide({ measures }: { measures: VoiceMeasures }) {
  return (
    <>
      <h2>What Northstar noticed</h2>
      <ul>
        {guideLines(measures).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
}
