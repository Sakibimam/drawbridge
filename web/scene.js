// One bascule bridge. CSS moves the parts.
const drawing = `
<svg viewBox="0 0 360 122" aria-hidden="true">
  <rect class="water" y="104" width="360" height="28"/>
  <path class="ripple" d="M14 116h34M88 114h22M200 117h24M300 115h40M160 111h26"/>
  <path class="pier" d="M118 82h22v50h-22zM240 82h22v50h-22z"/>
  <path class="road" d="M0 74h140v9H0zM240 74h120v9H240z"/>
  <g class="leaf">
    <path class="road" d="M139 74h101v9H139z"/>
    <path class="brace" d="M148 83l14 9h64l14-9"/>
  </g>
  <path class="tower" d="M244 74V40h14v34"/>
  <circle class="lamp" cx="251" cy="48" r="4.5"/>
  <g class="gate"><path d="M134 74V52"/><path class="bar" d="M134 54h-26"/></g>
  <g class="truck">
    <rect class="cargo" x="0" y="40" width="70" height="27" rx="2"/>
    <text x="35" y="58"></text>
    <path class="cab" d="M72 48h11l8 9v10H72z"/>
    <circle cx="16" cy="69" r="5"/><circle cx="54" cy="69" r="5"/><circle cx="80" cy="69" r="5"/>
  </g>
</svg>`;

/** Returns `show(state, cargo, stolen)`. States: waiting, crossed, held, back or none. */
export function scene(place) {
  place.innerHTML = drawing;
  return (state, cargo, stolen = false) => {
    const truck = place.querySelector('.truck');
    if (cargo !== undefined) {
      place.querySelector('text').textContent = cargo;
      place.classList.toggle('stolen', stolen);
    }
    truck.classList.toggle('drive', Boolean(state));
    place.classList.remove('waiting', 'crossed', 'held', 'back');
    truck.getBoundingClientRect(); // applies the start position before it moves
    if (state) place.classList.add(state);
  };
}
