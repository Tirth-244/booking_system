import { formatMoney } from '../api/api.js';

const STATUS_LABEL = { AVAILABLE: 'available', HELD: 'held', SOLD: 'sold' };

// Renders seats grouped by section and row. Purely presentational: the server
// decides availability; this only shows it and reports clicks.
export default function SeatMap({ seats, selectedIds, mySeatIds = [], currency, onToggle }) {
  const sections = [];
  for (const seat of seats) {
    let section = sections.find((s) => s.name === seat.section);
    if (!section) {
      section = { name: seat.section, price: seat.priceInMinorUnits, rows: new Map() };
      sections.push(section);
    }
    if (!section.rows.has(seat.row)) section.rows.set(seat.row, []);
    section.rows.get(seat.row).push(seat);
  }

  return (
    <div className="seatmap">
      <div className="stage">STAGE</div>
      {sections.map((section) => (
        <section key={section.name} className="section">
          <h3>
            {section.name} <span className="muted">· {formatMoney(section.price, currency)}</span>
          </h3>
          {[...section.rows.entries()].map(([row, rowSeats]) => (
            <div key={row} className="row">
              <span className="row-label">{row}</span>
              {rowSeats.map((seat) => {
                const selected = selectedIds.includes(seat.id);
                const mine = mySeatIds.includes(seat.id);
                const state = selected ? 'selected' : mine ? 'mine' : seat.status.toLowerCase();
                const label = `Seat ${seat.seatNumber}, ${seat.section}, ${formatMoney(seat.priceInMinorUnits, currency)}, ${
                  selected ? 'selected' : mine ? 'held by you' : STATUS_LABEL[seat.status]
                }`;
                return (
                  <button
                    key={seat.id}
                    type="button"
                    className={`seat seat-${state}`}
                    disabled={seat.status !== 'AVAILABLE'}
                    aria-pressed={selected}
                    aria-label={label}
                    title={label}
                    onClick={() => onToggle(seat)}
                  >
                    {seat.number}
                  </button>
                );
              })}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function Legend() {
  return (
    <ul className="legend" aria-label="Seat legend">
      <li><span className="swatch seat-available" /> Available</li>
      <li><span className="swatch seat-selected" /> Selected</li>
      <li><span className="swatch seat-held" /> Held</li>
      <li><span className="swatch seat-mine" /> Held by you</li>
      <li><span className="swatch seat-sold" /> Sold</li>
    </ul>
  );
}
