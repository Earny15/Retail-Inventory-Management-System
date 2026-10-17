import React, { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Card, CardContent, CardTitle } from '../ui/Card'

/** Card whose body is hidden until the header is clicked. */
export default function CollapsibleCard({ title, icon: Icon, count, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className={`w-full flex items-center justify-between p-3 sm:p-6 text-left ${open ? 'border-b border-gray-200' : ''}`}
      >
        <CardTitle className="flex items-center">
          {Icon && <Icon className="h-5 w-5 mr-2" />}
          {title}
          {count != null && <span className="ml-2 text-sm font-normal text-gray-500">({count})</span>}
        </CardTitle>
        {open ? <ChevronUp className="h-5 w-5 text-gray-400" /> : <ChevronDown className="h-5 w-5 text-gray-400" />}
      </button>
      {open && <CardContent>{children}</CardContent>}
    </Card>
  )
}
