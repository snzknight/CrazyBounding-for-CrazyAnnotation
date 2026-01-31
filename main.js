// ==UserScript==
// @name         狂拉-作业拉框辅助器 by snzknight
// @namespace    http://tampermonkey.net/
// @version      3.2
// @description  按`键自动复制图片链接并输入到对应回复框，可拖动悬浮框 + 面板按钮栏
// @author       snzknight
// @match        https://annot.aminer.cn/*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    let imageLinks = [];
    let replyInputs = [];
    let currentIndex = 0;
    let isRunning = false;
    let messageDiv = null;
    let lastCopiedLink = '';
    let warningBlocker = null;
    let autoPasteEnabled = true;

    // 拖拽相关变量
    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let messageDivStartX = 0;
    let messageDivStartY = 0;

    // 等待元素加载
    function waitForElement(selector, timeout = 10000) {
        return new Promise((resolve, reject) => {
            const startTime = Date.now();
            function checkElement() {
                const element = document.querySelector(selector);
                if (element) { resolve(element); return; }
                if (Date.now() - startTime > timeout) {
                    reject(new Error(`超时: 未找到元素: ${selector}`));
                    return;
                }
                setTimeout(checkElement, 500);
            }
            checkElement();
        });
    }

    function waitForElements(selector, timeout = 10000) {
        return new Promise((resolve) => {
            const startTime = Date.now();
            function checkElements() {
                const elements = document.querySelectorAll(selector);
                if (elements.length > 0) { resolve(elements); return; }
                if (Date.now() - startTime > timeout) { resolve([]); return; }
                setTimeout(checkElements, 500);
            }
            checkElements();
        });
    }

    // 设置警告消息拦截器
    function setupWarningBlocker() {
        if (warningBlocker) warningBlocker.disconnect();

        const existingWarnings = document.querySelectorAll('.ant-message-warning, .ant-message-custom-content');
        existingWarnings.forEach(warning => {
            if (warning.textContent.includes('请先选中一个父标签图形')) {
                warning.style.display = 'none';
                console.log('已隐藏现有警告:', warning.textContent);
            }
        });

        warningBlocker = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                mutation.addedNodes.forEach((node) => {
                    if (node.nodeType === 1) {
                        const checkAndHide = (element) => {
                            if (element.classList &&
                                (element.classList.contains('ant-message-warning') ||
                                 element.classList.contains('ant-message-custom-content')) &&
                                element.textContent.includes('请先选中一个父标签图形')) {
                                element.style.display = 'none';
                                console.log('已拦截警告消息:', element.textContent);
                                return true;
                            }
                            return false;
                        };

                        if (!checkAndHide(node)) {
                            const warnings = node.querySelectorAll('.ant-message-warning, .ant-message-custom-content');
                            warnings.forEach(warning => {
                                if (warning.textContent.includes('请先选中一个父标签图形')) {
                                    warning.style.display = 'none';
                                    console.log('已拦截子节点警告:', warning.textContent);
                                }
                            });
                        }
                    }
                });
            });
        });

        warningBlocker.observe(document.body, { childList: true, subtree: true });
        console.log('警告消息拦截器已启动');
    }

    // 初始化函数
    async function initializeScript() {
        console.log('开始初始化脚本...');

        setupWarningBlocker();

        // 等待图片容器
        const imageSelectors = [
            'div.sc-ivtrNd > div.ant-image.css-xvxkb2',
            'div.sc-ivtrNd div.ant-image.css-xvxkb2',
            'div[class*="sc-"] div.ant-image.css-xvxkb2',
            'div.ant-image.css-xvxkb2'
        ];

        let imageContainers = [];

        for (const selector of imageSelectors) {
            const containers = await waitForElements(selector, 3000);
            if (containers.length > 0) {
                imageContainers = Array.from(containers);
                console.log(`使用选择器 "${selector}" 找到 ${imageContainers.length} 个图片容器`);
                break;
            }
        }

        // 等待回复输入框
        const replySelectors = [
            'input[placeholder*="粘贴图片链接"]',
            'input[placeholder*="请粘贴图片链接"]',
            'input.ant-input[type="text"]'
        ];

        let inputs = [];

        for (const selector of replySelectors) {
            const inputElements = await waitForElements(selector, 3000);
            if (inputElements.length > 0) {
                inputs = Array.from(inputElements);
                console.log(`使用选择器 "${selector}" 找到 ${inputs.length} 个回复输入框`);
                break;
            }
        }

        if (imageContainers.length === 0 && inputs.length === 0) {
            console.log('未找到图片容器和回复输入框');
            showMessage('脚本错误', '未找到必要的页面元素');
            return;
        }

        setupScript(imageContainers, inputs);
    }

    function setupScript(imageContainers, replyInputElements) {
        imageLinks = [];

        if (imageContainers.length > 0) {
            const visibleContainers = imageContainers.filter(container => {
                const style = window.getComputedStyle(container);
                return style.display !== 'none' &&
                       style.visibility !== 'hidden' &&
                       container.offsetWidth > 0 &&
                       container.offsetHeight > 0;
            });

            visibleContainers.forEach((container, index) => {
                const img = container.querySelector('img.ant-image-img.css-xvxkb2');
                if (img && img.src) {
                    imageLinks.push({ src: img.src, container: container, index: index + 1 });
                }
            });
            console.log(`找到 ${imageLinks.length} 个图片链接`);
        }

        replyInputs = [];
        if (replyInputElements.length > 0) {
            replyInputs = replyInputElements
                .map((input, index) => ({ element: input, index: index + 1, rect: input.getBoundingClientRect() }))
                .sort((a, b) => a.rect.top - b.rect.top)
                .map((item, index) => ({ element: item.element, index: index + 1 }));
            console.log(`找到 ${replyInputs.length} 个回复输入框`);
        }

        createMessageDiv();

        setTimeout(() => loadMessagePosition(), 100);

        let message = '';
        if (imageLinks.length > 0 && replyInputs.length > 0) {
            message = `找到 ${imageLinks.length} 个图片链接和 ${replyInputs.length} 个回复框<br>`;
            message += `按 <strong>\`键</strong> 自动复制并输入到回复框<br>`;
            message += `按 <strong>Ctrl+T</strong> 切换自动粘贴: <span style="color:${autoPasteEnabled ? '#52c41a' : '#ff4d4f'}">${autoPasteEnabled ? '开启' : '关闭'}</span>`;
        } else if (imageLinks.length > 0) {
            message = `找到 ${imageLinks.length} 个图片链接<br>按 <strong>\`键</strong> 复制`;
        } else if (replyInputs.length > 0) {
            message = `找到 ${replyInputs.length} 个回复框<br>需要先复制图片链接`;
        }

        showMessage('脚本就绪', message);

        console.log('脚本初始化完成');
        console.log('图片链接数量:', imageLinks.length);
        console.log('回复框数量:', replyInputs.length);
    }

    /** ===========================
     *  面板：新增按钮栏（核心改动）
     *  =========================== */
    function createMessageDiv() {
        if (messageDiv) messageDiv.remove();

        messageDiv = document.createElement('div');
        messageDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: rgba(0, 0, 0, 0.9);
            color: white;
            padding: 0;
            border-radius: 8px;
            z-index: 10000;
            font-family: Arial, sans-serif;
            font-size: 14px;
            max-width: 460px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.4);
            border-left: 4px solid #1890ff;
            line-height: 1.4;
            user-select: none;
            resize: both;
            overflow: hidden;
            min-width: 260px;
            min-height: 120px;
        `;
        document.body.appendChild(messageDiv);

        // 标题栏
        const header = document.createElement('div');
        header.style.cssText = `
            background: rgba(24, 144, 255, 0.9);
            color: white;
            padding: 8px 12px;
            border-radius: 8px 8px 0 0;
            font-weight: bold;
            cursor: move;
            user-select: none;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 10px;
        `;
        header.innerHTML = `
            <span>狂拉-作业拉框辅助器 by snzknight</span>
            <span style="font-size:12px; opacity:0.8; cursor:pointer;" id="minimizeBtn">−</span>
        `;

        // ✅ 按钮栏（不参与拖拽）
        const controls = document.createElement('div');
        controls.id = 'panelControls';
        controls.style.cssText = `
            padding: 10px 12px 8px 12px;
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            border-bottom: 1px solid rgba(255,255,255,0.12);
            background: rgba(255,255,255,0.04);
        `;

        const mkBtn = (label, onClick, hint = '') => {
            const b = document.createElement('button');
            b.textContent = label;
            b.title = hint || label;
            b.style.cssText = `
                padding: 6px 8px;
                background: rgba(255, 255, 255, 0.10);
                color: white;
                border: 1px solid rgba(255, 255, 255, 0.18);
                border-radius: 6px;
                cursor: pointer;
                font-size: 12px;
                line-height: 1;
                transition: all 0.15s;
            `;
            b.addEventListener('mouseenter', () => {
                b.style.background = 'rgba(24, 144, 255, 0.45)';
                b.style.transform = 'translateY(-1px)';
            });
            b.addEventListener('mouseleave', () => {
                b.style.background = 'rgba(255, 255, 255, 0.10)';
                b.style.transform = 'translateY(0)';
            });
            b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
            b.addEventListener('click', (e) => {
                e.preventDefault(); e.stopPropagation();
                try { onClick(); } catch (err) { console.error(err); }
            });
            return b;
        };

        // ✅ 绑定你要的 8 个按钮
        controls.appendChild(mkBtn('Ctrl+R', () => resetScript(), '重置'));
        controls.appendChild(mkBtn('Ctrl+I', () => initializeScript(), '重新初始化'));
        controls.appendChild(mkBtn('Ctrl+Z', () => undoLast(), '撤销上一次自动输入'));
        controls.appendChild(mkBtn('·', () => runOnce(), '执行一次：复制+输入（同 ` 键）'));
        controls.appendChild(mkBtn('1', () => runAt(1), '处理第1张 → 回复1'));
        controls.appendChild(mkBtn('2', () => runAt(2), '处理第2张 → 回复2'));
        controls.appendChild(mkBtn('Shift+1', () => focusReply(1), '聚焦回复框1'));
        controls.appendChild(mkBtn('Shift+2', () => focusReply(2), '聚焦回复框2'));

        // 内容容器
        const content = document.createElement('div');
        content.id = 'messageContent';
        content.style.cssText = `
            padding: 12px;
            max-height: 320px;
            overflow-y: auto;
        `;

        messageDiv.appendChild(header);
        messageDiv.appendChild(controls);
        messageDiv.appendChild(content);

        // 拖拽仅绑定标题栏
        header.addEventListener('mousedown', startDrag);
        document.addEventListener('mousemove', doDrag);
        document.addEventListener('mouseup', stopDrag);

        // 最小化
        const minimizeBtn = header.querySelector('#minimizeBtn');
        minimizeBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            const contentDiv = messageDiv.querySelector('#messageContent');
            const controlDiv = messageDiv.querySelector('#panelControls');
            const isHidden = contentDiv.style.display === 'none';
            contentDiv.style.display = isHidden ? 'block' : 'none';
            controlDiv.style.display = isHidden ? 'flex' : 'none';
            this.textContent = isHidden ? '−' : '+';
        });

        // 双击标题栏返回默认位置
        header.addEventListener('dblclick', function() {
            messageDiv.style.top = '20px';
            messageDiv.style.right = '20px';
            messageDiv.style.bottom = 'auto';
            messageDiv.style.left = 'auto';
            saveMessagePosition();
        });

        // 右键菜单
        messageDiv.addEventListener('contextmenu', function(e) {
            e.preventDefault();
            showContextMenu(e.clientX, e.clientY);
        });
    }

    /** ===========================
     *  拖拽相关函数
     *  =========================== */
    function startDrag(e) {
        if (e.target.id === 'minimizeBtn') return;
        isDragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;

        const rect = messageDiv.getBoundingClientRect();
        messageDivStartX = rect.left;
        messageDivStartY = rect.top;

        messageDiv.style.transition = 'none';
        messageDiv.style.opacity = '0.9';
        document.body.style.userSelect = 'none';
    }

    function doDrag(e) {
        if (!isDragging) return;
        e.preventDefault();

        const deltaX = e.clientX - dragStartX;
        const deltaY = e.clientY - dragStartY;

        messageDiv.style.left = (messageDivStartX + deltaX) + 'px';
        messageDiv.style.top = (messageDivStartY + deltaY) + 'px';
        messageDiv.style.right = 'auto';
        messageDiv.style.bottom = 'auto';
    }

    function stopDrag() {
        if (!isDragging) return;
        isDragging = false;
        messageDiv.style.transition = 'all 0.3s ease';
        messageDiv.style.opacity = '1';
        document.body.style.userSelect = '';
        saveMessagePosition();
    }

    // 保存位置
    function saveMessagePosition() {
        if (!messageDiv) return;
        const rect = messageDiv.getBoundingClientRect();
        const position = { x: rect.left, y: rect.top, right: window.innerWidth - rect.right };
        try { localStorage.setItem('imageCopier_messagePosition', JSON.stringify(position)); }
        catch (e) { console.log('无法保存位置:', e); }
    }

    // 加载保存的位置
    function loadMessagePosition() {
        if (!messageDiv) return;
        try {
            const saved = localStorage.getItem('imageCopier_messagePosition');
            if (saved) {
                const position = JSON.parse(saved);
                messageDiv.style.left = position.x + 'px';
                messageDiv.style.top = position.y + 'px';
                messageDiv.style.right = 'auto';
            }
        } catch (e) {
            console.log('无法加载位置:', e);
        }
    }

    // 右键菜单功能
    function showContextMenu(x, y) {
        const existingMenu = document.getElementById('messageContextMenu');
        if (existingMenu) existingMenu.remove();

        const menu = document.createElement('div');
        menu.id = 'messageContextMenu';
        menu.style.cssText = `
            position: fixed;
            left: ${x}px;
            top: ${y}px;
            background: rgba(0, 0, 0, 0.95);
            color: white;
            border-radius: 4px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.3);
            z-index: 10001;
            min-width: 150px;
            overflow: hidden;
        `;

        const options = [
            { text: '重置位置', action: () => {
                messageDiv.style.top = '20px';
                messageDiv.style.right = '20px';
                messageDiv.style.left = 'auto';
                messageDiv.style.bottom = 'auto';
                localStorage.removeItem('imageCopier_messagePosition');
            }},
            { text: '不透明度: 高', action: () => messageDiv.style.opacity = '0.95' },
            { text: '不透明度: 中', action: () => messageDiv.style.opacity = '0.7' },
            { text: '不透明度: 低', action: () => messageDiv.style.opacity = '0.4' },
            { text: '关闭面板', action: () => { if (messageDiv) messageDiv.style.display = 'none'; }},
            { text: '显示面板', action: () => { if (messageDiv) messageDiv.style.display = 'block'; }}
        ];

        options.forEach(option => {
            const item = document.createElement('div');
            item.style.cssText = `
                padding: 8px 12px;
                cursor: pointer;
                transition: background 0.2s;
                font-size: 13px;
            `;
            item.textContent = option.text;
            item.addEventListener('mouseenter', () => item.style.background = 'rgba(24, 144, 255, 0.5)');
            item.addEventListener('mouseleave', () => item.style.background = 'transparent');
            item.addEventListener('click', () => { option.action(); menu.remove(); });
            menu.appendChild(item);
        });

        document.body.appendChild(menu);

        setTimeout(() => {
            const closeMenu = (e) => {
                if (!menu.contains(e.target)) {
                    menu.remove();
                    document.removeEventListener('click', closeMenu);
                }
            };
            document.addEventListener('click', closeMenu);
        }, 100);
    }

    function showMessage(title, content, link = '') {
        if (!messageDiv) return;
        const contentDiv = messageDiv.querySelector('#messageContent');
        if (!contentDiv) return;

        messageDiv.style.opacity = '1';

        let html = `
            <div style="font-weight:bold; margin-bottom:8px; font-size:16px; color:#1890ff;">${title}</div>
            <div>${content}</div>
        `;

        if (link) {
            const truncatedLink = link.length > 60 ? link.substring(0, 60) + '...' : link;
            html += `
                <div style="margin-top:8px; font-size:12px; color:#ccc; word-break:break-all; background:rgba(255,255,255,0.1); padding:4px; border-radius:3px;">
                    ${truncatedLink}
                </div>
            `;
        }

        contentDiv.innerHTML = html;

        setTimeout(() => {
            if (messageDiv && !isDragging) messageDiv.style.opacity = '0.7';
        }, 5000);
    }

    /** ===========================
     *  主功能：复制并输入
     *  =========================== */
    function copyAndInputImageLink() {
        if (imageLinks.length === 0) {
            showMessage('没有图片', '未找到可复制的图片链接');
            return;
        }

        if (currentIndex >= imageLinks.length) {
            showMessage('任务完成', '✅ 所有图片链接已处理完成！按Ctrl+R重置');
            console.log('所有图片链接已处理完成');
            return;
        }

        const link = imageLinks[currentIndex];
        lastCopiedLink = link.src;

        navigator.clipboard.writeText(link.src)
            .then(() => {
                console.log(`已复制链接 ${currentIndex + 1}/${imageLinks.length}: ${link.src}`);

                showMessage(
                    `已复制 ${currentIndex + 1}/${imageLinks.length}`,
                    `链接已复制到剪贴板<br>正在自动输入到回复框...`,
                    link.src
                );

                highlightCurrentImage(link.container);

                setTimeout(() => inputToReplyField(), 300);

                currentIndex++;
            })
            .catch(err => {
                console.error('复制失败:', err);
                showMessage('复制失败', '请检查控制台查看错误信息');
            });
    }

    function inputToReplyField() {
        if (!lastCopiedLink) {
            showMessage('复制失败', '未找到已复制的链接');
            return;
        }

        if (replyInputs.length === 0) {
            showMessage('没有回复框', '未找到回复输入框');
            return;
        }

        const inputIndex = currentIndex - 1;
        if (inputIndex >= replyInputs.length) {
            showMessage('回复框不足', `已处理 ${currentIndex} 个链接，但只有 ${replyInputs.length} 个回复框`);
            return;
        }

        const replyInput = replyInputs[inputIndex].element;

        if (setInputValueRobustly(replyInput, lastCopiedLink)) {
            console.log(`已输入到第 ${inputIndex + 1} 个回复框:`, lastCopiedLink);

            setTimeout(() => {
                simulateEnterKey(replyInput);
                setTimeout(() => replyInput.blur(), 100);
            }, 200);

            showMessage(
                `已完成 ${inputIndex + 1}/${imageLinks.length}`,
                `链接已输入到第 ${inputIndex + 1} 个回复框并回车<br>继续按\`或点“·”处理下一个图片`,
                lastCopiedLink
            );

            highlightCurrentReply(replyInput, inputIndex + 1);
        } else {
            showMessage('输入失败', '无法将链接输入到回复框，请手动操作');
        }
    }

    function simulateEnterKey(element) {
        if (!element) return;
        try {
            const enterKeyEvent = new KeyboardEvent('keydown', {
                key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
                bubbles: true, cancelable: true
            });
            const enterKeyUpEvent = new KeyboardEvent('keyup', {
                key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
                bubbles: true, cancelable: true
            });

            element.dispatchEvent(enterKeyEvent);
            element.dispatchEvent(enterKeyUpEvent);

            const form = element.closest('form');
            if (form) {
                const submitButton = form.querySelector('button[type="submit"], input[type="submit"]');
                if (submitButton) submitButton.click();
                else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            }
        } catch (error) {
            console.error('模拟回车键失败:', error);
        }
    }

    function setInputValueRobustly(inputElement, value) {
        if (!inputElement) return false;

        try {
            inputElement.focus();
            inputElement.value = value;
            triggerAllEvents(inputElement);

            try {
                const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                if (valueSetter) {
                    valueSetter.call(inputElement, value);
                    triggerAllEvents(inputElement);
                }
            } catch (e) {}

            setTimeout(() => {
                if (inputElement.value !== value) {
                    console.log('前两种方法无效，尝试模拟用户输入');
                    simulateUserInput(inputElement, value);
                }
            }, 100);

            return true;
        } catch (error) {
            console.error('设置输入框值失败:', error);
            return false;
        }
    }

    function triggerAllEvents(element) {
        const events = ['input', 'change', 'focus'];
        events.forEach(eventType => {
            element.dispatchEvent(new Event(eventType, { bubbles: true, cancelable: true }));
        });

        const reactEvent = new Event('input', { bubbles: true });
        reactEvent.simulated = true;
        element.dispatchEvent(reactEvent);
    }

    function simulateUserInput(inputElement, value) {
        if (!inputElement) return;
        try {
            inputElement.focus();
            inputElement.select();

            if (document.execCommand && document.execCommand('insertText', false, value)) {
                triggerAllEvents(inputElement);
                return;
            }

            inputElement.value = '';
            triggerAllEvents(inputElement);

            for (let i = 0; i < value.length; i++) {
                const char = value[i];
                const startPos = inputElement.selectionStart ?? inputElement.value.length;

                inputElement.value = inputElement.value.substring(0, startPos) + char + inputElement.value.substring(inputElement.selectionEnd ?? startPos);
                inputElement.selectionStart = inputElement.selectionEnd = startPos + 1;

                inputElement.dispatchEvent(new Event('input', { bubbles: true }));
            }

            inputElement.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (error) {
            console.error('模拟用户输入失败:', error);
        }
    }

    /** ===========================
     *  新增：按钮对应的动作封装
     *  =========================== */
    function runOnce() {
        if (isRunning) return;
        isRunning = true;

        if (imageLinks.length === 0) initializeScript();
        else copyAndInputImageLink();

        setTimeout(() => { isRunning = false; }, 220);
    }

    function runAt(n) {
        if (isRunning) return;
        if (n <= 0) return;

        // 确保初始化过
        if (imageLinks.length === 0) {
            initializeScript();
            showMessage('提示', '尚未完成初始化，请稍后再点一次该按钮');
            return;
        }

        if (n > imageLinks.length) {
            showMessage('超出范围', `当前仅找到 ${imageLinks.length} 张图片`);
            return;
        }

        // 跳转并执行：第 n 张 → 回复 n
        currentIndex = n - 1;
        runOnce();
    }

    function focusReply(n) {
        if (replyInputs.length === 0) {
            showMessage('没有回复框', '未找到回复输入框');
            return;
        }
        if (n > replyInputs.length) {
            showMessage('超出范围', `当前仅找到 ${replyInputs.length} 个回复框`);
            return;
        }
        const el = replyInputs[n - 1].element;
        el.focus();
        highlightCurrentReply(el, n);
        showMessage('已聚焦', `已聚焦到第 ${n} 个回复框`);
    }

    // ✅ 新增：撤销（Ctrl+Z）
    function undoLast() {
        if (replyInputs.length === 0) {
            showMessage('无法撤销', '未找到回复输入框');
            return;
        }
        if (currentIndex <= 0) {
            showMessage('无法撤销', '当前没有可撤销的操作');
            return;
        }

        const lastIndex = currentIndex - 1; // 上一次写入的 reply index
        if (lastIndex >= replyInputs.length) {
            // 极端情况：回复框不足时不做清空
            currentIndex = Math.max(0, currentIndex - 1);
            showMessage('已回退', `已回退到索引 ${currentIndex + 1}`);
            return;
        }

        const el = replyInputs[lastIndex].element;
        setInputValueRobustly(el, '');
        el.blur();

        currentIndex = Math.max(0, currentIndex - 1);
        lastCopiedLink = '';

        showMessage('已撤销', `已清空第 ${lastIndex + 1} 个回复框，并回退一步<br>当前索引：${currentIndex + 1}`);
        console.log('undoLast -> currentIndex:', currentIndex);
    }

    /** ===========================
     *  高亮、重置、切换等（你原来的）
     *  =========================== */
    function highlightCurrentImage(container) {
        if (!container) return;
        imageLinks.forEach(item => {
            if (item.container && item.container.style) {
                item.container.style.boxShadow = 'none';
                item.container.style.border = 'none';
            }
        });
        container.style.transition = 'all 0.3s ease';
        container.style.boxShadow = '0 0 0 3px #1890ff';
        container.style.border = '2px solid rgba(24, 144, 255, 0.5)';
        container.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function highlightCurrentReply(inputElement, index) {
        if (!inputElement) return;

        replyInputs.forEach(item => {
            if (item.element && item.element.style) {
                item.element.style.boxShadow = 'none';
                item.element.style.border = 'none';
                item.element.style.background = '';
            }
        });

        inputElement.style.transition = 'all 0.3s ease';
        inputElement.style.boxShadow = '0 0 0 2px #52c41a';
        inputElement.style.border = '2px solid rgba(82, 196, 26, 0.3)';
        inputElement.style.background = 'rgba(82, 196, 26, 0.05)';
        inputElement.scrollIntoView({ behavior: 'smooth', block: 'center' });

        const replyBlock = inputElement.closest('div.sc-kPzEAs.giozJQ');
        if (replyBlock && replyBlock.style) {
            replyBlock.style.transition = 'all 0.3s ease';
            replyBlock.style.boxShadow = '0 0 0 2px #faad14';
            replyBlock.style.border = '1px solid rgba(250, 173, 20, 0.3)';
            replyBlock.style.background = 'rgba(250, 173, 20, 0.05)';
        }
    }

    function resetScript() {
        currentIndex = 0;
        lastCopiedLink = '';

        imageLinks.forEach(item => {
            if (item.container && item.container.style) {
                item.container.style.boxShadow = 'none';
                item.container.style.border = 'none';
            }
        });

        replyInputs.forEach(item => {
            if (item.element && item.element.style) {
                item.element.style.boxShadow = 'none';
                item.element.style.border = 'none';
                item.element.style.background = '';
            }
        });

        document.querySelectorAll('div.sc-kPzEAs.giozJQ').forEach(block => {
            if (block.style) {
                block.style.boxShadow = 'none';
                block.style.border = 'none';
                block.style.background = '';
            }
        });

        showMessage('已重置', '处理位置已重置<br>可以重新开始操作');
        console.log('脚本已重置');
    }

    function toggleAutoPaste() {
        autoPasteEnabled = !autoPasteEnabled;

x
        let message = '';
        if (imageLinks.length > 0 && replyInputs.length > 0) {
            message = `找到 ${imageLinks.length} 个图片链接和 ${replyInputs.length} 个回复框<br>`;
            message += `按 <strong>\`键</strong> 自动复制并输入到回复框<br>`;
            message += `按 <strong>Ctrl+T</strong> 切换自动粘贴: <span style="color:${autoPasteEnabled ? '#52c41a' : '#ff4d4f'}">${autoPasteEnabled ? '开启' : '关闭'}</span>`;
        }

        showMessage('设置已更新', `自动粘贴功能已${autoPasteEnabled ? '开启' : '关闭'}<br>${message}`);
        console.log(`自动粘贴功能已${autoPasteEnabled ? '开启' : '关闭'}`);
    }

    // 键盘事件监听
    document.addEventListener('keydown', function(event) {
        // `键 - 一键复制并输入
        if (event.key === '`' || event.key === '~' || event.keyCode === 192) {
            event.preventDefault();
            runOnce();
        }

        // Ctrl+R - 重置
        if ((event.key === 'r' || event.key === 'R' || event.keyCode === 82) && event.ctrlKey) {
            event.preventDefault();
            resetScript();
        }

        // Ctrl+I - 重新初始化
        if ((event.key === 'i' || event.key === 'I' || event.keyCode === 73) && event.ctrlKey) {
            event.preventDefault();
            initializeScript();
        }

        // ✅ Ctrl+Z - 撤销
        if ((event.key === 'z' || event.key === 'Z' || event.keyCode === 90) && event.ctrlKey) {
            event.preventDefault();
            undoLast();
        }

        // Ctrl+T - 切换自动粘贴
        if ((event.key === 't' || event.key === 'T' || event.keyCode === 84) && event.ctrlKey) {
            event.preventDefault();
            toggleAutoPaste();
        }

        // Ctrl+H - 显示帮助
        if ((event.key === 'h' || event.key === 'H' || event.keyCode === 72) && event.ctrlKey) {
            event.preventDefault();
            showHelp();
        }
    });

    // 显示操作指南
    function showHelp() {
        const helpText = `
            <div style="font-weight:bold; margin-bottom:10px; color:#1890ff;">操作指南</div>
            <div style="line-height:1.6;">
                <strong>\`键 / “·”按钮</strong> - 一键复制图片链接并输入到回复框<br>
                <strong>Ctrl+R / 面板按钮</strong> - 重置所有状态<br>
                <strong>Ctrl+I / 面板按钮</strong> - 重新初始化脚本<br>
                <strong>Ctrl+Z / 面板按钮</strong> - 撤销上一次自动输入<br>
                <strong>Shift+1/2（面板按钮）</strong> - 聚焦回复框1/2<br>
                <strong>Ctrl+T</strong> - 切换自动粘贴功能<br>
                <strong>Ctrl+H</strong> - 显示帮助信息<br>
                <br>
                当前状态：<br>
                - 自动粘贴: <span style="color:${autoPasteEnabled ? '#52c41a' : '#ff4d4f'}">${autoPasteEnabled ? '开启' : '关闭'}</span><br>
                - 警告拦截: <span style="color:#52c41a">开启</span><br>
                <br>
                工作流程：<br>
                1. 按\`或点“·”自动处理第1张 → 回复1<br>
                2. 继续按\`或点“·”处理第2张 → 回复2<br>
                3. 依次类推...<br>
                <br>
                悬浮框控制：<br>
                - 拖动标题栏可移动悬浮框<br>
                - 双击标题栏返回默认位置<br>
                - 右下角可调整大小<br>
                - 右键点击显示控制菜单<br>
                - 点击"−"按钮可最小化（按钮栏也会一起隐藏）
            </div>
        `;
        showMessage('操作指南', helpText);
    }

    // 页面加载后启动
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            setTimeout(() => {
                initializeScript();
                setTimeout(showHelp, 2000);
            }, 1000);
        });
    } else {
        setTimeout(() => {
            initializeScript();
            setTimeout(showHelp, 2000);
        }, 1000);
    }

    // 添加帮助按钮到页面
    const helpButton = document.createElement('button');
    helpButton.innerHTML = '?';
    helpButton.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        width: 40px;
        height: 40px;
        border-radius: 50%;
        background: #1890ff;
        color: white;
        border: none;
        font-size: 20px;
        font-weight: bold;
        cursor: pointer;
        z-index: 9999;
        box-shadow: 0 2px 10px rgba(0,0,0,0.3);
        transition: all 0.3s ease;
    `;
    helpButton.addEventListener('mouseenter', () => {
        helpButton.style.transform = 'scale(1.1)';
        helpButton.style.background = '#52c41a';
    });
    helpButton.addEventListener('mouseleave', () => {
        helpButton.style.transform = 'scale(1)';
        helpButton.style.background = '#1890ff';
    });
    helpButton.addEventListener('click', showHelp);

    setTimeout(() => {
        if (document.body) document.body.appendChild(helpButton);
    }, 2000);

    window.addEventListener('beforeunload', function() {
        if (messageDiv) saveMessagePosition();
        const menu = document.getElementById('messageContextMenu');
        if (menu) menu.remove();
    });

    console.log('图片链接一键复制与输入脚本（可拖动悬浮框+按钮栏）已加载 v3.2');
})();
