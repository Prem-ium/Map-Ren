import maplibregl from 'maplibre-gl';
import * as pmtiles from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';

// ============================================================
// CONFIGURATION
// ============================================================

const PMTILES_URL = 'https://pub-XXX.r2.dev/test-map.pmtiles';
const TILE_SIZE = 256;

// ============================================================
// DOM
// ============================================================

const renderButton = document.getElementById('render');
const statusElement = document.getElementById('status');
const outputElement = document.getElementById('output');
const logElement = document.getElementById('log');
const tileInfoElement = document.getElementById('tile-info');
const singleTileCheckbox = document.getElementById('single-tile');
const widthInput = document.getElementById('width');
const heightInput = document.getElementById('height');
const zoomInput = document.getElementById('zoom');
const darkModeButton = document.getElementById('dark-mode');
const developerButton = document.getElementById('developer');
const developerModal = document.getElementById('developer-modal');
const developerClose = document.getElementById('developer-close');
const htmlTab = document.getElementById('html-tab');
const javascriptTab = document.getElementById('javascript-tab');
const sourceViewer = document.getElementById('source-viewer');
const viewSourceButton = document.getElementById('view-source');
const copySourceButton = document.getElementById('copy-source');

// ============================================================
// STATE
// ============================================================

let currentSource = 'html';
const sourceCache = { html: null, javascript: null };

// ============================================================
// LOGGING
// ============================================================

function log(...messages) {
    console.log(...messages);
    if (!logElement) return;

    const text = messages.map(message => {
        if (typeof message === 'object') {
            try {
                return JSON.stringify(message, null, 2);
            } catch {
                return String(message);
            }
        }
        return String(message);
    }).join(' ');

    logElement.textContent += text + '\n';
}

function setStatus(message) {
    console.log(message);
    if (statusElement) statusElement.textContent = message;
}
// ============================================================
// DARK MODE
// ============================================================

function applyDarkMode(enabled) {
    document.body.classList.toggle('dark', enabled);

    if (darkModeButton) {
        darkModeButton.textContent = enabled
            ? '☀️ Light Mode'
            : '🌙 Dark Mode';
    }

    localStorage.setItem(
        'pmtiles-dark-mode',
        enabled ? 'true' : 'false'
    );
}

function initializeDarkMode() {
    const saved = localStorage.getItem('pmtiles-dark-mode');

    // Dark mode is the default.
    if (saved === null) {
        applyDarkMode(true);
        return;
    }

    applyDarkMode(saved === 'true');
}

if (darkModeButton) {
    darkModeButton.addEventListener('click', () => {
        const enabled = document.body.classList.contains('dark');
        applyDarkMode(!enabled);
    });
}

// ============================================================
// DEVELOPER BUTTON VISIBILITY
// ============================================================

// Developer mode is only available at:
//
// https://your-site.pages.dev/dev
//
// It stays completely hidden everywhere else.

function initializeDeveloperMode() {
    if (!developerButton) {
        return;
    }

    const isDevPage =
        window.location.pathname === '/dev' ||
        window.location.pathname === '/dev/';

    if (isDevPage) {
        developerButton.style.display = '';
        developerButton.removeAttribute('hidden');
    } else {
        developerButton.style.display = 'none';
        developerButton.setAttribute('hidden', '');
    }
}


// ============================================================
// PMTILES URL
// ============================================================

function validatePMTilesURL() {
    let url;

    try {
        url = new URL(PMTILES_URL);
    } catch {
        throw new Error(`Invalid PMTiles URL:\n${PMTILES_URL}`);
    }

    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('PMTiles URL must use HTTP or HTTPS.');
    }

    return url.href;
}

// ============================================================
// PMTILES BYTE RANGE TEST
// ============================================================

async function testPMTilesRangeSupport() {
    const url = validatePMTilesURL();

    log('==============================================');
    log('Testing PMTiles HTTP byte-range support...');

    let response;

    try {
        response = await fetch(url, {
            method: 'GET',
            headers: { Range: 'bytes=0-99' },
            cache: 'no-store'
        });
    } catch (error) {
        throw new Error(`Could not fetch PMTiles file.\n\n${error.message}`);
    }

    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');
    const acceptRanges = response.headers.get('accept-ranges');
    const allowOrigin = response.headers.get('access-control-allow-origin');

    log('Range response status:', response.status);
    log('Content-Length:', contentLength);
    log('Content-Range:', contentRange);
    log('Accept-Ranges:', acceptRanges);
    log('Access-Control-Allow-Origin:', allowOrigin);

    if (response.status !== 206) {
        throw new Error([
            'PMTiles server does not support HTTP byte ranges.',
            '',
            'Expected HTTP 206 Partial Content.',
            `Received HTTP ${response.status}.`,
            '',
            'The server must respond with 206 to:',
            'Range: bytes=0-99'
        ].join('\n'));
    }

    if (!contentRange) {
        throw new Error(
            'Server returned HTTP 206 but did not provide Content-Range.'
        );
    }

    const data = await response.arrayBuffer();

    log('Received range bytes:', data.byteLength);

    if (data.byteLength !== 100) {
        throw new Error(
            `Range request returned ${data.byteLength} bytes instead of 100.`
        );
    }

    log('✓ PMTiles byte-range support is working.');
    return true;
}

// ============================================================
// PMTILES PROTOCOL
// ============================================================

const protocol = new pmtiles.Protocol();

maplibregl.addProtocol('pmtiles', protocol.tile);

const archive = new pmtiles.PMTiles(PMTILES_URL);

protocol.add(archive);

// ============================================================
// LAT/LON -> XYZ
// ============================================================

function lonLatToTile(longitude, latitude, zoom) {
    const n = 2 ** zoom;

    const x = Math.floor(
        ((longitude + 180) / 360) * n
    );

    const latitudeRad = latitude * Math.PI / 180;

    const y = Math.floor(
        (
            1 -
            Math.asinh(Math.tan(latitudeRad)) / Math.PI
        ) / 2 * n
    );

    return { x, y, z: zoom };
}

// ============================================================
// XYZ -> CENTER
// ============================================================

function tileToCenter(x, y, z) {
    const n = 2 ** z;

    const longitude = ((x + 0.5) / n) * 360 - 180;

    const latitudeRadians = Math.atan(
        Math.sinh(
            Math.PI * (1 - 2 * (y + 0.5) / n)
        )
    );

    const latitude = latitudeRadians * 180 / Math.PI;

    return [longitude, latitude];
}

// ============================================================
// VALIDATION
// ============================================================

function validateCoordinates(
    latitude,
    longitude,
    zoom,
    width,
    height,
    singleTile
) {
    if (!Number.isFinite(latitude)) {
        throw new Error('Latitude must be a number.');
    }

    if (!Number.isFinite(longitude)) {
        throw new Error('Longitude must be a number.');
    }

    if (latitude < -85.051129 || latitude > 85.051129) {
        throw new Error(
            'Latitude must be between -85.051129 and 85.051129.'
        );
    }

    if (longitude < -180 || longitude > 180) {
        throw new Error(
            'Longitude must be between -180 and 180.'
        );
    }

    if (!Number.isFinite(zoom) || zoom < 0 || zoom > 22) {
        throw new Error('Zoom must be between 0 and 22.');
    }

    if (singleTile && !Number.isInteger(zoom)) {
        throw new Error(
            'Single-tile mode requires an integer zoom level.'
        );
    }

    if (!singleTile) {
        if (!Number.isInteger(width) || width < 256 || width > 8192) {
            throw new Error(
                'Width must be an integer between 256 and 8192.'
            );
        }

        if (!Number.isInteger(height) || height < 256 || height > 8192) {
            throw new Error(
                'Height must be an integer between 256 and 8192.'
            );
        }
    }
}

// ============================================================
// MAP STYLE
// ============================================================

function createStyle(vectorLayers) {
    const layers = [{
        id: 'background',
        type: 'background',
        paint: {
            'background-color': '#ffffff'
        }
    }];

    vectorLayers.forEach((vectorLayer, index) => {
        const sourceLayer = vectorLayer.id;

        layers.push({
            id: `polygon-${index}`,
            type: 'fill',
            source: 'pmtiles',
            'source-layer': sourceLayer,
            filter: ['==', ['geometry-type'], 'Polygon'],
            paint: {
                'fill-color': '#2196f3',
                'fill-opacity': 0.65
            }
        });

        layers.push({
            id: `line-${index}`,
            type: 'line',
            source: 'pmtiles',
            'source-layer': sourceLayer,
            filter: ['==', ['geometry-type'], 'LineString'],
            paint: {
                'line-color': '#ff1744',
                'line-width': 1.5
            }
        });

        layers.push({
            id: `point-${index}`,
            type: 'circle',
            source: 'pmtiles',
            'source-layer': sourceLayer,
            filter: ['==', ['geometry-type'], 'Point'],
            paint: {
                'circle-color': '#1a237e',
                'circle-radius': 4
            }
        });
    });

    return {
        version: 8,
        sources: {
            pmtiles: {
                type: 'vector',
                url: `pmtiles://${PMTILES_URL}`
            }
        },
        layers
    };
}

// ============================================================
// WAIT FOR MAP
// ============================================================

function waitForMapIdle(map) {
    return new Promise((resolve, reject) => {
        let finished = false;

        function cleanup() {
            map.off('idle', onIdle);
            map.off('error', onError);
        }

        function onIdle() {
            if (finished) return;

            finished = true;
            cleanup();
            resolve();
        }

        function onError(event) {
            if (finished) return;

            finished = true;
            cleanup();

            reject(
                event.error ||
                new Error('MapLibre error.')
            );
        }

        map.on('idle', onIdle);
        map.on('error', onError);
    });
}

// ============================================================
// RENDER
// ============================================================

async function renderArea({
    latitude,
    longitude,
    zoom,
    width,
    height,
    singleTile
}) {
    validateCoordinates(
        latitude,
        longitude,
        zoom,
        width,
        height,
        singleTile
    );

    let renderWidth = width;
    let renderHeight = height;
    let renderZoom = zoom;
    let renderCenter = [longitude, latitude];
    let tile = null;

    if (singleTile) {
        tile = lonLatToTile(
            longitude,
            latitude,
            zoom
        );

        log(`Requested coordinate: ${latitude}, ${longitude}`);
        log(`Calculated XYZ: ${tile.z}/${tile.x}/${tile.y}`);

        renderCenter = tileToCenter(
            tile.x,
            tile.y,
            tile.z
        );

        renderWidth = TILE_SIZE;
        renderHeight = TILE_SIZE;
        renderZoom = tile.z;

        log(
            `Tile center: ${renderCenter[1]}, ${renderCenter[0]}`
        );

        log('Single tile output: 256 x 256');
    } else {
        log(`Viewport center: ${latitude}, ${longitude}`);
        log(`Viewport zoom: ${zoom}`);
        log(`Viewport size: ${width} x ${height}`);
    }

    log('==============================================');
    log('Reading PMTiles metadata...');

    const metadata = await archive.getMetadata();
    const vectorLayers = metadata.vector_layers || [];

    log(
        'Vector layers:',
        vectorLayers.map(layer => layer.id)
    );

    if (vectorLayers.length === 0) {
        log('WARNING: No vector_layers found.');
    }

    const container = document.createElement('div');

    Object.assign(container.style, {
        position: 'fixed',
        left: '-10000px',
        top: '0',
        width: `${renderWidth}px`,
        height: `${renderHeight}px`,
        visibility: 'visible'
    });

    document.body.appendChild(container);

    log('Creating MapLibre map...');

    const map = new maplibregl.Map({
        container,
        center: renderCenter,
        zoom: renderZoom,
        preserveDrawingBuffer: true,
        renderWorldCopies: false,
        interactive: false,
        attributionControl: false,
        style: createStyle(vectorLayers)
    });

    try {
        setStatus(
            singleTile
                ? `Loading tile ${tile.z}/${tile.x}/${tile.y}...`
                : 'Loading PMTiles data...'
        );

        await waitForMapIdle(map);

        log('MapLibre is idle.');

        await new Promise(resolve => {
            requestAnimationFrame(() => {
                requestAnimationFrame(resolve);
            });
        });

        const canvas = map.getCanvas();

        log(
            `Canvas dimensions: ${canvas.width} x ${canvas.height}`
        );

        setStatus('Creating PNG...');

        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob(result => {
                if (!result) {
                    reject(
                        new Error(
                            'Canvas.toBlob() returned null.'
                        )
                    );
                    return;
                }

                resolve(result);
            }, 'image/png');
        });

        log(`PNG generated: ${blob.size} bytes`);

        return { blob, tile };
    } finally {
        log('Cleaning up MapLibre...');
        map.remove();
        container.remove();
    }
}

// ============================================================
// DOWNLOAD
// ============================================================

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
        URL.revokeObjectURL(url);
    }, 1000);
}

// ============================================================
// SINGLE TILE UI
// ============================================================

function updateSingleTileUI() {
    if (!singleTileCheckbox) return;

    const singleTile = singleTileCheckbox.checked;

    if (widthInput) widthInput.disabled = singleTile;
    if (heightInput) heightInput.disabled = singleTile;

    if (tileInfoElement) {
        tileInfoElement.style.display = singleTile ? 'block' : 'none';
    }

    if (zoomInput) {
        zoomInput.step = singleTile ? '1' : '0.1';
    }

    if (singleTile) updateTileInfo();
}

// ============================================================
// TILE INFO
// ============================================================

function updateTileInfo() {
    if (!singleTileCheckbox?.checked || !tileInfoElement) return;

    const latElement = document.getElementById('lat');
    const lonElement = document.getElementById('lon');

    const latitude = Number(latElement?.value);
    const longitude = Number(lonElement?.value);
    const zoom = Number(zoomInput?.value);

    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        !Number.isInteger(zoom)
    ) {
        tileInfoElement.textContent =
            'XYZ: enter valid coordinates and an integer zoom';
        return;
    }

    try {
        const tile = lonLatToTile(
            longitude,
            latitude,
            zoom
        );

        tileInfoElement.textContent =
            `XYZ tile: ${tile.z}/${tile.x}/${tile.y}`;
    } catch {
        tileInfoElement.textContent =
            'XYZ: invalid coordinates';
    }
}

// ============================================================
// INPUT EVENTS
// ============================================================

singleTileCheckbox?.addEventListener(
    'change',
    updateSingleTileUI
);

document.getElementById('lat')?.addEventListener(
    'input',
    updateTileInfo
);

document.getElementById('lon')?.addEventListener(
    'input',
    updateTileInfo
);

zoomInput?.addEventListener(
    'input',
    updateTileInfo
);

// ============================================================
// RENDER BUTTON
// ============================================================

renderButton?.addEventListener('click', async () => {
    renderButton.disabled = true;

    if (logElement) {
        logElement.textContent = '';
    }

    try {
        const latitude = Number(
            document.getElementById('lat')?.value
        );

        const longitude = Number(
            document.getElementById('lon')?.value
        );

        const zoom = Number(
            zoomInput?.value
        );

        const width = Number(
            widthInput?.value
        );

        const height = Number(
            heightInput?.value
        );

        const singleTile =
            singleTileCheckbox?.checked || false;

        setStatus('Testing PMTiles server...');

        await testPMTilesRangeSupport();

        setStatus(
            singleTile
                ? 'Rendering single tile...'
                : 'Rendering viewport...'
        );

        const result = await renderArea({
            latitude,
            longitude,
            zoom,
            width,
            height,
            singleTile
        });

        const imageUrl = URL.createObjectURL(
            result.blob
        );

        if (outputElement) {
            outputElement.src = imageUrl;
        }

        let filename;

        if (singleTile && result.tile) {
            filename =
                `tile-${result.tile.z}-${result.tile.x}-${result.tile.y}.png`;
        } else {
            filename = [
                'map',
                latitude,
                longitude,
                `z${zoom}`,
                `${width}x${height}`
            ].join('_') + '.png';
        }

        downloadBlob(
            result.blob,
            filename
        );

        if (singleTile && result.tile) {
            setStatus(
                `Done — tile ${result.tile.z}/${result.tile.x}/${result.tile.y}`
            );
        } else {
            setStatus(`Done — ${filename}`);
        }

        log(`Saved: ${filename}`);
    } catch (error) {
        console.error('Rendering failed:', error);

        setStatus(
            `ERROR: ${error.message}`
        );

        log(
            `ERROR: ${error.stack || error}`
        );
    } finally {
        renderButton.disabled = false;
    }
});

// ============================================================
// DEVELOPER WINDOW
// ============================================================

function openDeveloper() {
    if (!developerModal) return;

    developerModal.classList.add('open');
    developerModal.setAttribute(
        'aria-hidden',
        'false'
    );

    loadSource(currentSource);
}

function closeDeveloper() {
    if (!developerModal) return;

    developerModal.classList.remove('open');
    developerModal.setAttribute(
        'aria-hidden',
        'true'
    );
}

developerButton?.addEventListener(
    'click',
    openDeveloper
);

developerClose?.addEventListener(
    'click',
    closeDeveloper
);

developerModal?.addEventListener(
    'click',
    event => {
        if (event.target === developerModal) {
            closeDeveloper();
        }
    }
);

document.addEventListener(
    'keydown',
    event => {
        if (event.key === 'Escape') {
            closeDeveloper();
        }
    }
);

// ============================================================
// SOURCE VIEWER
// ============================================================

async function loadSource(type) {
    currentSource = type;

    htmlTab?.classList.toggle(
        'active',
        type === 'html'
    );

    javascriptTab?.classList.toggle(
        'active',
        type === 'javascript'
    );

    if (sourceViewer) {
        sourceViewer.textContent =
            'Loading source...';
    }

    try {
        // IMPORTANT:
        // HTML comes from the deployed index.html.
        // JavaScript comes from public/main-source.js.

        const url =
            type === 'html'
                ? '/index.html'
                : '/main-source.js';

        if (sourceCache[type] !== null) {
            sourceViewer.textContent =
                sourceCache[type];
            return;
        }

        const response = await fetch(url, {
            cache: 'no-store'
        });

        if (!response.ok) {
            throw new Error(
                `Unable to load ${url}: HTTP ${response.status}`
            );
        }

        const source = await response.text();

        sourceCache[type] = source;

        sourceViewer.textContent = source;
    } catch (error) {
        sourceViewer.textContent =
            `Unable to load source.\n\n${error.message}`;
    }
}

// ============================================================
// SOURCE TABS
// ============================================================

htmlTab?.addEventListener(
    'click',
    () => loadSource('html')
);

javascriptTab?.addEventListener(
    'click',
    () => loadSource('javascript')
);

// ============================================================
// VIEW SOURCE
// ============================================================

viewSourceButton?.addEventListener(
    'click',
    () => {
        loadSource(currentSource);

        if (sourceViewer) {
            sourceViewer.scrollTop = 0;
        }
    }
);

// ============================================================
// COPY SOURCE
// ============================================================

copySourceButton?.addEventListener(
    'click',
    async () => {
        try {
            await navigator.clipboard.writeText(
                sourceViewer?.textContent || ''
            );

            copySourceButton.textContent =
                'Copied!';

            setTimeout(() => {
                copySourceButton.textContent =
                    'Copy';
            }, 1200);
        } catch (error) {
            console.error(
                'Copy failed:',
                error
            );

            copySourceButton.textContent =
                'Copy failed';

            setTimeout(() => {
                copySourceButton.textContent =
                    'Copy';
            }, 1200);
        }
    }
);

// ============================================================
// STARTUP
// ============================================================

initializeDarkMode();
updateSingleTileUI();

log('PMTiles Geographic Renderer initialized.');
log('Ready.');