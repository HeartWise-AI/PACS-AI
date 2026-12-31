import Mousetrap from 'mousetrap';
import focusedControlPlugin from './focusedControlPlugin';
import pausePlugin from './pausePlugin';
import recordPlugin from './recordPlugin';

recordPlugin(Mousetrap);
focusedControlPlugin(Mousetrap);
pausePlugin(Mousetrap);

export default Mousetrap;
