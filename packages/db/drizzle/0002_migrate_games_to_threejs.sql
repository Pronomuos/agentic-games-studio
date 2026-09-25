UPDATE "games"
SET "engine" = 'threejs'
WHERE "engine"::text IN ('phaser', 'playcanvas');
