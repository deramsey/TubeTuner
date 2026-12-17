import { useState } from 'react';
import { Button, Card, ChannelBadge, Chip, IconButton, ProgressBar, Sheet, Toast, Wordmark } from '../components';

export default function DevComponents() {
  const [sheetOpen, setSheetOpen] = useState(false);
  return (
    <div className="gallery">
      <header className="gallery__header">
        <Wordmark />
        <span className="gallery__tag">Component gallery</span>
      </header>
      <section className="gallery__grid">
        <Card>
          <h2>Buttons</h2>
          <div className="gallery__row">
            <Button variant="primary" size="lg">Tune In</Button>
            <Button variant="secondary">Start Over</Button>
            <Button variant="ghost">Ghost</Button>
            <Button disabled>Disabled</Button>
          </div>
          <div className="gallery__row">
            <IconButton label="Favorite">★</IconButton>
            <IconButton label="Guide">▦</IconButton>
            <IconButton label="Favorite" pressed>★</IconButton>
          </div>
        </Card>
        <Card>
          <h2>Chips</h2>
          <div className="gallery__row">
            <Chip active>All</Chip>
            <Chip accent="#22D3EE">Science</Chip>
            <Chip accent="#7C5CFF">Tech</Chip>
            <Chip accent="#F97316">Food</Chip>
          </div>
        </Card>
        <Card>
          <h2>Channel badges</h2>
          <div className="gallery__row">
            <ChannelBadge number={101} title="Veritasium" accent="#22D3EE" />
            <ChannelBadge number={204} title="Tech" accent="#7C5CFF" />
            <ChannelBadge number={501} title="Food" accent="#F97316" />
          </div>
        </Card>
        <Card>
          <h2>Progress</h2>
          <ProgressBar value={68} label="Live progress" />
          <ProgressBar value={100} label="Complete" />
        </Card>
        <Card>
          <h2>Feedback</h2>
          <div className="gallery__stack">
            <Toast message="Now tuned to channel 101" kind="success" />
            <Toast message="Live stream unavailable" kind="error" />
          </div>
        </Card>
        <Card>
          <h2>Sheet</h2>
          <Button onClick={() => setSheetOpen(true)}>Open sheet</Button>
          <Sheet open={sheetOpen} title="Guide" onClose={() => setSheetOpen(false)}>
            <p>Sheet content resizes the viewing area.</p>
          </Sheet>
        </Card>
      </section>
    </div>
  );
}
