import React from 'react';
import './Tile.css';

const Dot = () => <div className="dot"></div>;

const Face = ({ value, colorPips = false }) => {
  return (
    <div className={`face value-${value} ${colorPips ? `pinta-${value}` : ''}`}>
      {Array.from({ length: value }).map((_, i) => (
        <Dot key={i} />
      ))}
    </div>
  );
};

const Tile = ({
  left,
  right,
  isFaceUp = true,
  isSelected = false,
  isPlayable = true,
  onClick,
  style,
  colorPips = false,
  playerColorClass = '',
}) => {
  const isDouble = left === right;
  const pipsCls = playerColorClass ? `player-pips ${playerColorClass}` : colorPips ? 'color-pips' : '';
  return (
    <div 
      className={`tile componente-ficha-estructura ${isFaceUp ? 'face-up' : 'face-down'} ${isSelected ? 'selected' : ''} ${isPlayable ? 'es-jugable' : 'not-playable'} ${isDouble ? 'is-double' : ''}`}
      onClick={onClick}
      style={style}
    >
      {isFaceUp ? (
        <div className={`tile-inner ${pipsCls}`}>
          <Face value={left} colorPips={colorPips && !playerColorClass} />
          <div className="divider">
            <span className="divider-rivet"></span>
          </div>
          <Face value={right} colorPips={colorPips && !playerColorClass} />
        </div>
      ) : (
        <div className="tile-back"></div>
      )}
    </div>
  );
};

export default Tile;
