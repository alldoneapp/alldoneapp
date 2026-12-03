import React, { forwardRef, useImperativeHandle, useRef } from 'react'

// The rich Quill input stands in as a plain field with the same label, placeholder and change/submit contract.
export default forwardRef(function Composer({ label, placeholder, onChangeText }, ref) {
    const field = useRef(null)
    useImperativeHandle(
        ref,
        () => ({
            focus: () => field.current?.focus(),
            clear: () => (field.current.value = ''),
            setContent: text => (field.current.value = text),
            getPane: () => null,
        }),
        []
    )
    return (
        <textarea
            ref={field}
            aria-label={label}
            placeholder={placeholder}
            rows={2}
            onChange={event => onChangeText(event.target.value)}
            style={{
                width: '100%',
                border: 0,
                outline: 0,
                resize: 'none',
                background: 'transparent',
                color: 'var(--anna-ink)',
                font: 'inherit',
                fontSize: 15,
            }}
        />
    )
})
