import Trial from './Trial.jsx';
import items from '../../../scripts/figure_families/reviewed/catalog.json';

export default function Library({ onExit }) {
  return <Trial items={items} onExit={onExit} />;
}
