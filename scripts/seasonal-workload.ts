import { writeFileSync } from 'node:fs';
import { balancedCargo, cargoWorkload, defaultCalendar } from '../src/data/seasonalCargo';
const config = cargoWorkload('compact', 42, { blockedAisle: false, machineCrossing: false, christmasNextWeek: false }, balancedCargo(), defaultCalendar());
writeFileSync(process.argv[2], JSON.stringify(config));
