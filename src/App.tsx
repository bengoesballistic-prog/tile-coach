import {App as WearablesApp, Page} from '@wearables-ui-toolkit/mrbd';
import {CardList, LineEditor} from './ui/Card.tsx';
import {useScreen, type Screen} from './ui/nav.ts';
import {Review} from './ui/Review.tsx';
import {Say} from './ui/Say.tsx';
import {Setup} from './ui/Setup.tsx';
import {Table} from './ui/Table.tsx';

function show(screen: Screen) {
  switch (screen.name) {
    case 'setup': return <Setup midHand={false} />;
    case 'settings': return <Setup midHand />;
    case 'table': return <Table />;
    case 'say': return <Say />;
    case 'card': return <CardList />;
    case 'line': return <LineEditor id={screen.id} />;
    case 'review': return <Review />;
  }
}

export default function App() {
  const {screen, depth} = useScreen();
  return (
    <WearablesApp>
      <Page key={`${depth}-${screen.name}`} showHeader={false} enableSystemBarInset={false}>{show(screen)}</Page>
    </WearablesApp>
  );
}
