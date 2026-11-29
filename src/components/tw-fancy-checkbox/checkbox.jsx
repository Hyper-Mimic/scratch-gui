import React from 'react';
import PropTypes from 'prop-types';
import styles from './checkbox.css';
import classNames from 'classnames';

const FancyCheckbox = props => (
    <input
        {...props}
        type="checkbox"
        className={classNames(props.className, styles.checkbox)}
    />
);

FancyCheckbox.propTypes = {
    className: PropTypes.string
};

const FancyRadio = props => (
    <input
        {...props}
        type="radio"
        className={classNames(props.className, styles.radio)}
    />
);

FancyRadio.propTypes = {
    className: PropTypes.string
};

export {FancyRadio};
export default FancyCheckbox;
