/**
 * Fast path for VM.loadProject, behind the "优化作品加载速度" setting.
 *
 * The stock VM validates every project with `scratch-parser`, whose validate
 * step calls `ajv.compile(schema)` on *every* load and then walks the whole
 * project against the schema. On a large project that is a large chunk of the
 * open time. The VM's own `deserializeProject` already tolerates well-formed
 * SB2/SB3 JSON, so for projects we can cheaply recognise we skip the validator
 * and go straight to deserialization.
 *
 * Safety: anything we cannot recognise, or any JSON/zip error, falls back to
 * the original loadProject (full validation + sb1 + sb3fix salvage). The check
 * below runs BEFORE deserializeProject, which calls runtime.clear() -- once
 * deserialization starts we never fall back, because a second clear would
 * dispose the half-built runtime.
 */

import JSZip from '@turbowarp/jszip';

// Matches scratch-parser/lib/parse.js: a backspace control character used to
// appear in old projects. Native JSON.parse rejects it, so if we see it we
// hand the project back to the original parser, which strips it.
const HAS_BACKSPACE_CONTROL = /[\b]/;

const isArrayBufferView = value =>
    typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value);

/** Decode a zip project to its project.json string via the same JSZip the stock parser uses. */
const zipToProjectString = async input => {
    const zip = await JSZip.loadAsync(input);
    // Whole project (isSprite = false): look for project.json at root or one level deep.
    const file = zip.file(/^([^/]*\/)?project\.json$/)[0];
    if (!file) throw new Error('[fast-project-loader] project.json not found in zip');
    return file.async('string');
};

/**
 * Turn the loadProject input into {json, zip}. Throws to signal "use fallback".
 * @returns {Promise<{json: object, zip: ?JSZip}>}
 */
const decodeInput = async input => {
    let text;
    let zip = null;

    if (input && typeof input === 'object' && !isArrayBufferView(input) &&
        !(typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer)) {
        // Already a project.json object. sb3.deserialize mutates the blocks map
        // in place (it deletes primitive entries and rewrites inputs), so clone
        // before handing it over -- the original may be a cached asset. The
        // stock VM does the same via JSON.stringify -> parse.
        let json;
        try {
            json = JSON.parse(JSON.stringify(input));
        } catch (error) {
            throw new Error('[fast-project-loader] cannot clone project object');
        }
        return {json, zip: null};
    }

    if (typeof input === 'string') {
        text = input;
    } else if (isArrayBufferView(input)) {
        const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        // Zip local-file signature "PK\x03\x04". Anything else (sb1 / raw json
        // bytes) is left to the original parser.
        if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
            throw new Error('[fast-project-loader] not a zip buffer');
        }
        text = await zipToProjectString(input);
        // Keep the zip so asset loading still works.
        zip = await JSZip.loadAsync(input);
    } else if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) {
        if (input.byteLength < 4) throw new Error('[fast-project-loader] buffer too short');
        const head = new Uint8Array(input, 0, 4);
        if (head[0] !== 0x50 || head[1] !== 0x4b) {
            throw new Error('[fast-project-loader] not a zip buffer');
        }
        text = await zipToProjectString(input);
        zip = await JSZip.loadAsync(input);
    } else {
        throw new Error('[fast-project-loader] unsupported input');
    }

    if (HAS_BACKSPACE_CONTROL.test(text)) {
        throw new Error('[fast-project-loader] backspace control character needs full parser');
    }
    return {json: JSON.parse(text), zip};
};

/**
 * Cheap structural check + version inference. A raw sb3 project.json has NO
 * projectVersion field -- scratch-parser's validate() adds it after matching a
 * schema. deserializeProject() needs it (virtual-machine.js:733), so infer it
 * here from the root shape and write it back.
 */
const looksLikeProject = json => {
    if (!json || typeof json !== 'object') return false;
    if (Array.isArray(json.targets)) {
        // sb3: targets array + meta.semver starting with 3.
        const semver = json.meta && json.meta.semver;
        if (typeof semver !== 'string' || semver.indexOf('3.') !== 0) return false;
        json.projectVersion = 3;
        return true;
    }
    if (Array.isArray(json.sprites)) {
        // sb2: the stock parser assigns version 2 after its schema matches.
        json.projectVersion = 2;
        return true;
    }
    return false;
};

const install = vm => {
    if (!vm || typeof vm.loadProject !== 'function') return false;
    if (vm.__hmFastProjectLoader) return true; // idempotent

    const originalLoadProject = vm.loadProject;
    const fastLoadProject = async input => {
        let decoded;
        try {
            decoded = await decodeInput(input);
            if (!looksLikeProject(decoded.json)) {
                throw new Error('[fast-project-loader] unrecognised project structure');
            }
        } catch (error) {
            // Nothing has been disposed yet -- safe to let the original parser
            // handle validation, sb1 conversion and sb3fix salvage.
            return originalLoadProject.call(vm, input);
        }

        // From here on there is no fallback: deserializeProject clears the
        // runtime on entry. Mirror the tail of the stock loadProject exactly.
        return vm.deserializeProject(decoded.json, decoded.zip)
            .then(() => vm.runtime.handleProjectLoaded())
            .catch(error => {
                if (error && Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                    return Promise.reject(JSON.stringify(error));
                }
                return Promise.reject(error);
            });
    };

    fastLoadProject.__hmOriginal = originalLoadProject;
    vm.loadProject = fastLoadProject;
    vm.__hmFastProjectLoader = true;
    return true;
};

const uninstall = vm => {
    if (!vm || !vm.__hmFastProjectLoader) return;
    const loader = vm.loadProject;
    if (loader && loader.__hmOriginal) vm.loadProject = loader.__hmOriginal;
    delete vm.__hmFastProjectLoader;
};

export {install, uninstall};
export default install;
