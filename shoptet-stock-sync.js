// ==UserScript==
// @name         Shoptet Sklad → VšeBezLepku Expirace
// @namespace    http://tampermonkey.net/
// @version      2.1
// @description  Synchronizuje stavy skladu do VšeBezLepku aplikace pro sledování trvanlivosti (všechny stránky)
// @author       VšeBezLepku
// @match        *://*.myshoptet.com/admin/sklad/*
// @match        *://*.shoptet.cz/admin/sklad/*
// @include      */admin/sklad/*
// @connect      vsebezlepku-orders.vercel.app
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(function() {
    'use strict';

    const APP_URL = 'https://vsebezlepku-orders.vercel.app';
    // For local testing, uncomment this:
    // const APP_URL = 'http://localhost:3000';

    const SYNC_KEY = 'vbl-sync-active';
    const SYNC_COUNT_KEY = 'vbl-sync-count';
    const SYNC_PAGE_KEY = 'vbl-sync-page';
    const SYNC_NAMES_KEY = 'vbl-sync-names';

    console.log("VšeBezLepku Expirace: Script v2.1 spuštěn.");

    function getCurrentPage() {
        const current = document.querySelector('strong[data-testid="buttonCurrentPage"]');
        return current ? parseInt(current.textContent.trim(), 10) : 1;
    }

    function getNextPageLink() {
        return document.querySelector('a[data-testid="buttonNextPage"]');
    }

    function collectRows() {
        const rows = document.querySelectorAll('tr[data-lasteditedid]');
        const batchData = [];
        const rowsMap = new Map();

        rows.forEach((row) => {
            const codeCell = row.querySelector('td:nth-child(3) span');
            const stockInput = row.querySelector('input[name^="stock"]');
            const nameContainer = row.querySelector('.name-inner');
            const nameStrong = row.querySelector('.name-inner strong');
            const targetEl = nameStrong || nameContainer;

            if (codeCell && stockInput && targetEl) {
                const code = codeCell.innerText.trim();
                const stock = stockInput.value.trim();
                const stockNum = parseInt(stock, 10);

                if (code && !isNaN(stockNum) && stockNum >= 0) {
                    let productName = "";
                    if (nameStrong) {
                        productName = nameStrong.innerText.trim();
                    } else if (nameContainer) {
                        productName = nameContainer.innerText.trim().split('\n')[0];
                    }

                    batchData.push({ code, stock, name: productName });
                    rowsMap.set(code, row);
                }
            }
        });

        return { batchData, rowsMap };
    }

    function processCurrentPage(isAutoChain = false) {
        const page = getCurrentPage();
        const { batchData, rowsMap } = collectRows();

        if (batchData.length === 0) {
            if (!isAutoChain) {
                updateButtonStatus("Žádné produkty na stránce", false);
                setTimeout(() => updateButtonStatus("🔄 Sync trvanlivosti (všechny stránky)", false), 2000);
            } else {
                goToNextPageOrFinish(0);
            }
            return;
        }

        const prevCount = parseInt(sessionStorage.getItem(SYNC_COUNT_KEY) || '0', 10);
        updateButtonStatus(`Stránka ${page}: odesílám ${batchData.length} produktů...`, true);

        // Accumulate synced product names across pages
        const prevNames = JSON.parse(sessionStorage.getItem(SYNC_NAMES_KEY) || '[]');
        const currentNames = batchData.map(item => item.name);
        sessionStorage.setItem(SYNC_NAMES_KEY, JSON.stringify([...prevNames, ...currentNames]));

        sendBatchToApp(batchData, rowsMap, () => {
            const newTotal = prevCount + batchData.length;
            sessionStorage.setItem(SYNC_COUNT_KEY, String(newTotal));
            goToNextPageOrFinish(newTotal);
        }, () => {
            // On error, stop the chain
            sessionStorage.removeItem(SYNC_KEY);
            sessionStorage.removeItem(SYNC_COUNT_KEY);
            sessionStorage.removeItem(SYNC_PAGE_KEY);
        });
    }

    function goToNextPageOrFinish(totalSynced) {
        const nextLink = getNextPageLink();
        if (nextLink) {
            const page = getCurrentPage();
            sessionStorage.setItem(SYNC_PAGE_KEY, String(page + 1));
            updateButtonStatus(`Stránka ${page} hotovo (${totalSynced} celkem). Přecházím...`, true);
            setTimeout(() => {
                nextLink.click();
            }, 500);
        } else {
            // Last page — cleanup stale products then finish
            const allNames = JSON.parse(sessionStorage.getItem(SYNC_NAMES_KEY) || '[]');
            cleanupStaleProducts(allNames, () => {
                sessionStorage.removeItem(SYNC_KEY);
                sessionStorage.removeItem(SYNC_PAGE_KEY);
                sessionStorage.removeItem(SYNC_COUNT_KEY);
                sessionStorage.removeItem(SYNC_NAMES_KEY);
                updateButtonStatus(`✅ Hotovo! Synchronizováno ${totalSynced} produktů`, false);
                setTimeout(() => updateButtonStatus("🔄 Sync trvanlivosti (všechny stránky)", false), 4000);
            });
        }
    }

    function cleanupStaleProducts(syncedNames, onDone, force = false) {
        GM_xmlhttpRequest({
            method: "POST",
            url: `${APP_URL}/api/stock/cleanup-stale`,
            data: JSON.stringify({ syncedProductNames: syncedNames, force }),
            headers: { "Content-Type": "application/json" },
            timeout: 30000,
            onload: function(response) {
                if (response.status === 409) {
                    // Server refused: cleanup would zero many products / remove expiration dates
                    const result = JSON.parse(response.responseText);
                    const list = result.staleProducts.slice(0, 15)
                        .map(p => `• ${p.productName} (${p.totalCount} ks${p.datedPieces ? `, ${p.datedPieces} ks s datem` : ''})`)
                        .join('\n');
                    const more = result.staleProducts.length > 15 ? `\n… a dalších ${result.staleProducts.length - 15}` : '';
                    const ok = confirm(
                        `⚠️ ${result.message}\n\n${list}${more}\n\n` +
                        `Tyto produkty nebyly na Shoptetu nalezeny. Pokud jsi sync nespustil z nefiltrovaného ` +
                        `seznamu od 1. stránky, dej ZRUŠIT.\n\nOK = opravdu vynulovat (data se uloží do archivu).`
                    );
                    if (ok) {
                        cleanupStaleProducts(syncedNames, onDone, true);
                    } else {
                        console.warn("VšeBezLepku: Čištění zrušeno uživatelem.");
                        onDone();
                    }
                    return;
                }
                if (response.status === 200) {
                    const result = JSON.parse(response.responseText);
                    if (result.zeroed > 0) {
                        console.log(`VšeBezLepku: Vyčištěno ${result.zeroed} produktů, které nejsou na Shoptetu.`);
                    }
                }
                onDone();
            },
            onerror: function() {
                console.error("VšeBezLepku: Chyba při čištění starých produktů");
                onDone();
            }
        });
    }

    function sendBatchToApp(batchData, rowsMap, onSuccess, onError, force = false) {
        GM_xmlhttpRequest({
            method: "POST",
            url: `${APP_URL}/api/stock`,
            data: JSON.stringify({ items: batchData, force }),
            headers: { "Content-Type": "application/json" },
            timeout: 30000,
            onload: function(response) {
                if (response.status === 409) {
                    // Server refused: this page would wipe all expiration dates of several products
                    const result = JSON.parse(response.responseText);
                    const list = result.wipes.slice(0, 15)
                        .map(w => `• ${w.productName}: ${w.from} → ${w.to} ks (${w.datedPieces} ks s datem)`)
                        .join('\n');
                    const more = result.wipes.length > 15 ? `\n… a dalších ${result.wipes.length - 15}` : '';
                    const ok = confirm(
                        `⚠️ ${result.message}\n\n${list}${more}\n\n` +
                        `Zkontroluj, že Shoptet ukazuje správné stavy skladu (správný sklad, žádný filtr).\n\n` +
                        `OK = opravdu uložit (smazaná data se uloží do archivu)\nZRUŠIT = zastavit synchronizaci`
                    );
                    if (ok) {
                        sendBatchToApp(batchData, rowsMap, onSuccess, onError, true);
                    } else {
                        updateButtonStatus("⛔ Sync zastaven", false);
                        if (onError) onError();
                    }
                    return;
                }
                if (response.status === 200) {
                    try {
                        const responseMap = JSON.parse(response.responseText);
                        for (const [code, data] of Object.entries(responseMap)) {
                            const row = rowsMap.get(code);
                            if (row) {
                                const nameContainer = row.querySelector('.name-inner');
                                const nameStrong = row.querySelector('.name-inner strong');
                                displayExpirationInfo(data, nameStrong || nameContainer);
                            }
                        }
                        if (onSuccess) onSuccess();
                    } catch (e) {
                        console.error("VšeBezLepku: Chyba JSON:", e);
                        updateButtonStatus("❌ Chyba dat", false);
                        if (onError) onError();
                    }
                } else {
                    console.error("VšeBezLepku: HTTP chyba", response.status, response.responseText);
                    updateButtonStatus(`❌ Chyba ${response.status}`, false);
                    if (onError) onError();
                }
            },
            onerror: function(err) {
                console.error("VšeBezLepku: Síťová chyba", err);
                updateButtonStatus("❌ Chyba sítě", false);
                if (onError) onError();
            }
        });
    }

    function displayExpirationInfo(data, element) {
        const parent = element.parentNode;
        const oldInfo = parent.querySelector('.tm-vbl-info');
        if (oldInfo) oldInfo.remove();

        if (!data.found || !data.earliest) return;

        const info = data.earliest;
        const expDate = new Date(info.date);
        const today = new Date();

        const diffTime = expDate - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        const dateStr = expDate.toLocaleDateString('cs-CZ');

        const span = document.createElement('span');
        span.className = 'tm-vbl-info';
        span.style.fontWeight = 'bold';
        span.style.marginLeft = '8px';
        span.style.fontSize = '13px';

        let iconHtml = "";
        let textColor = "#333";

        if (diffDays <= 14) {
            textColor = "#d60000";
            iconHtml = " <span style='font-size:1.3em' title='Kritické!'>💀</span>";
        } else if (diffDays <= 30) {
            textColor = "#d60000";
            iconHtml = " <span style='color:#d60000; font-weight:900; font-size:1.3em'>❗</span>";
        } else if (diffDays <= 60) {
            textColor = "#e67e22";
            iconHtml = " <span style='color:#e67e22; font-weight:900; font-size:1.3em'>!</span>";
        } else {
            textColor = "#27ae60";
        }

        span.style.color = textColor;

        const totalExpCount = data.expirations.reduce((sum, e) => sum + e.count, 0);
        const unassigned = data.totalCount - totalExpCount;

        let text = `${info.count} ks → ${dateStr}`;
        if (data.expirations.length > 1) {
            text += ` (+${data.expirations.length - 1} další)`;
        }
        if (unassigned > 0) {
            text += ` | ${unassigned} bez data`;
        }

        span.innerText = ` ${text}`;
        if (iconHtml) span.innerHTML += iconHtml;

        if (element.tagName === 'STRONG') element.after(span);
        else element.appendChild(span);
    }

    // --- UI ---
    function createRefreshButton() {
        if (document.getElementById('tm-vbl-btn')) return;

        const btn = document.createElement('div');
        btn.id = 'tm-vbl-btn';
        btn.innerText = '🔄 Sync trvanlivosti (všechny stránky)';

        Object.assign(btn.style, {
            position: 'fixed',
            bottom: '20px',
            right: '20px',
            backgroundColor: '#007bff',
            color: 'white',
            padding: '10px 15px',
            borderRadius: '5px',
            cursor: 'pointer',
            zIndex: '9999',
            boxShadow: '0 2px 5px rgba(0,0,0,0.3)',
            fontWeight: 'bold',
            fontFamily: 'Arial, sans-serif',
            fontSize: '14px'
        });

        btn.onclick = () => {
            sessionStorage.setItem(SYNC_KEY, 'true');
            sessionStorage.setItem(SYNC_COUNT_KEY, '0');
            sessionStorage.setItem(SYNC_PAGE_KEY, '1');
            sessionStorage.setItem(SYNC_NAMES_KEY, '[]');
            processCurrentPage(false);
        };
        document.body.appendChild(btn);
    }

    function updateButtonStatus(text, isLoading) {
        const btn = document.getElementById('tm-vbl-btn');
        if (btn) {
            btn.innerText = text;
            btn.style.backgroundColor = isLoading ? '#e67e22' : '#007bff';
        }
    }

    // On page load: create button + auto-continue if mid-sync
    setTimeout(() => {
        createRefreshButton();

        if (sessionStorage.getItem(SYNC_KEY) === 'true') {
            updateButtonStatus(`Pokračuji sync (stránka ${getCurrentPage()})...`, true);
            setTimeout(() => processCurrentPage(true), 500);
        }
    }, 1500);

})();
