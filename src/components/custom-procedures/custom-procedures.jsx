// custom-procedures.jsx
import PropTypes from 'prop-types';
import React from 'react';
import Modal from '../../containers/modal.jsx';
import Box from '../box/box.jsx';
import FancyCheckbox from '../tw-fancy-checkbox/checkbox.jsx';
import { defineMessages, injectIntl, intlShape, FormattedMessage } from 'react-intl';

import booleanInputIcon from './icon--boolean-input.svg';
import textInputIcon from './icon--text-input.svg';
import labelIcon from './icon--label.svg';

import styles from './custom-procedures.css';

const messages = defineMessages({
    myblockModalTitle: {
        defaultMessage: 'Make a Block',
        description: 'Title for the modal where you create a custom block.',
        id: 'gui.customProcedures.myblockModalTitle'
    },
});

const CustomProcedures = props => {
    const {
        componentRef,
        intl,
        onAddBoolean,
        onAddLabel,
        onAddTextNumber,
        onCancel,
        onClosing,
        onOk,
        onToggleWarp,
        warp,
    } = props;

    return (
        <>
            <Modal
                className={styles.modalContent}
                contentLabel={intl.formatMessage(messages.myblockModalTitle)}
                onClosing={onClosing}
                onRequestClose={onCancel}
                id="customProceduresModal"
            >
                {/* The Cancel/OK buttons have to close through the modal so they play the same
                    exit animation as the close button in the modal header. */}
                {({requestClose}) => (
                    <React.Fragment>
                        <Box
                            className={styles.workspace}
                            componentRef={componentRef}
                        />
                        <Box className={styles.body}>
                            <div className={styles.optionsRow}>
                                <div
                                    className={styles.optionCard}
                                    role="button"
                                    tabIndex="0"
                                    onClick={onAddTextNumber}
                                >
                                    <img
                                        className={styles.optionIcon}
                                        src={textInputIcon}
                                        draggable={false}
                                    />
                                    <div className={styles.optionTitle}>
                                        <FormattedMessage
                                            defaultMessage="Add an input"
                                            description="Label for button to add a number/text input"
                                            id="gui.customProcedures.addAnInputNumberText"
                                        />
                                    </div>
                                    <div className={styles.optionDescription}>
                                        <FormattedMessage
                                            defaultMessage="number or text"
                                            description="Description of the number/text input type"
                                            id="gui.customProcedures.numberTextType"
                                        />
                                    </div>
                                </div>
                                <div
                                    className={styles.optionCard}
                                    role="button"
                                    tabIndex="0"
                                    onClick={onAddBoolean}
                                >
                                    <img
                                        className={styles.optionIcon}
                                        src={booleanInputIcon}
                                        draggable={false}
                                    />
                                    <div className={styles.optionTitle}>
                                        <FormattedMessage
                                            defaultMessage="Add an input"
                                            description="Label for button to add a boolean input"
                                            id="gui.customProcedures.addAnInputBoolean"
                                        />
                                    </div>
                                    <div className={styles.optionDescription}>
                                        <FormattedMessage
                                            defaultMessage="boolean"
                                            description="Description of the boolean input type"
                                            id="gui.customProcedures.booleanType"
                                        />
                                    </div>
                                </div>
                                <div
                                    className={styles.optionCard}
                                    role="button"
                                    tabIndex="0"
                                    onClick={onAddLabel}
                                >
                                    <img
                                        className={styles.optionIcon}
                                        src={labelIcon}
                                        draggable={false}
                                    />
                                    <div className={styles.optionTitle}>
                                        <FormattedMessage
                                            defaultMessage="Add a label"
                                            description="Label for button to add a label"
                                            id="gui.customProcedures.addALabel"
                                        />
                                    </div>
                                </div>
                            </div>
                            <div className={styles.checkboxRow}>
                                <label>
                                    <FancyCheckbox
                                        checked={warp}
                                        onChange={onToggleWarp}
                                    />
                                    <FormattedMessage
                                        defaultMessage="Run without screen refresh"
                                        description="Label for checkbox to run without screen refresh"
                                        id="gui.customProcedures.runWithoutScreenRefresh"
                                    />
                                </label>
                            </div>

                            <Box className={styles.buttonRow}>
                                <button
                                    className={styles.cancelButton}
                                    onClick={requestClose}
                                >
                                    <FormattedMessage
                                        defaultMessage="Cancel"
                                        description="Label for button to cancel custom procedure edits"
                                        id="gui.customProcedures.cancel"
                                    />
                                </button>
                                <button
                                    className={styles.okButton}
                                    onClick={() => onOk(requestClose)}
                                >
                                    <FormattedMessage
                                        defaultMessage="OK"
                                        description="Label for button to save new custom procedure"
                                        id="gui.customProcedures.ok"
                                    />
                                </button>
                            </Box>
                        </Box>
                    </React.Fragment>
                )}
            </Modal>

        </>
    );
};

CustomProcedures.propTypes = {
    componentRef: PropTypes.func.isRequired,
    intl: intlShape,
    onAddBoolean: PropTypes.func.isRequired,
    onAddLabel: PropTypes.func.isRequired,
    onAddTextNumber: PropTypes.func.isRequired,
    onCancel: PropTypes.func.isRequired,
    onClosing: PropTypes.func,
    onOk: PropTypes.func.isRequired,
    onToggleWarp: PropTypes.func.isRequired,
    warp: PropTypes.bool.isRequired,
};

CustomProcedures.defaultProps = {
};

export default injectIntl(CustomProcedures);
