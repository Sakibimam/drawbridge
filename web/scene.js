// One bascule bridge, drawn once and used for both tokens. CSS moves the parts.
export const scene = `
<svg viewBox="0 0 360 132" aria-hidden="true">
  <rect class="water" y="104" width="360" height="28"/>
  <path class="ripple" d="M14 116h34M92 122h22M232 115h30M300 124h40M160 120h26"/>
  <path class="pier" d="M98 82h22v50H98zM240 82h22v50h-22z"/>
  <path class="road" d="M0 74h120v9H0zM240 74h120v9H240z"/>
  <g class="leaf">
    <path class="road" d="M120 74h120v9H120z"/>
    <path class="brace" d="M128 83l14 9h84l14-9"/>
  </g>
  <path class="tower" d="M244 74V40h14v34"/>
  <circle class="lamp" cx="251" cy="48" r="4.5"/>
  <g class="gate"><path d="M112 74V52"/><path class="bar" d="M112 54H86"/></g>
  <g class="truck">
    <rect class="cargo" x="0" y="40" width="70" height="27" rx="2"/>
    <text x="35" y="58"></text>
    <path class="cab" d="M72 48h11l8 9v10H72z"/>
    <circle cx="16" cy="69" r="5"/><circle cx="54" cy="69" r="5"/><circle cx="80" cy="69" r="5"/>
  </g>
</svg>`;
