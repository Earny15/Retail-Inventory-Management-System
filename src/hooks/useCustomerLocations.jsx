import { useQuery } from '@tanstack/react-query'
import { fetchCustomerLocations } from '../services/customerLocationService'

const NONE = []

// Ship-to locations of one customer (active and inactive, Main Address first).
//   available          false when ADD-CUSTOMER-LOCATIONS.sql hasn't been run yet
//   defaultLocationId  the customer's Main Address — the Ship To to use when the
//                      user hasn't picked another location
export function useCustomerLocations(customerId) {
  const { data, isLoading } = useQuery({
    queryKey: ['customer-locations', customerId],
    queryFn: () => fetchCustomerLocations(customerId),
    enabled: !!customerId
  })
  const locations = data?.locations || NONE
  const defaultLocation = locations.find(l => l.is_default && l.is_active && l.customer_id === customerId)
  return {
    locations,
    available: data?.available ?? true,
    defaultLocationId: defaultLocation?.id || null,
    isLoading: !!customerId && isLoading
  }
}
